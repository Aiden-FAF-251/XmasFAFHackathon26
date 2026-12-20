import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { filterPageItems, mergeItemsToBlocks } from '../extension/article-cleaner.js';
import { readPageText } from '../extension/content.js';
import { PagePlayer } from '../extension/page-player.js';

/** Minimal fake DOM node so content.js::readPageText can be tested directly in Node. */
const makeText = (data) => ({ nodeType: 3, data, parentElement: null });

const makeElement = (tag, attrs = {}, children = []) => {
  const { style = {}, rect = { left: 200, top: 100, width: 760, height: 400 }, ...props } = attrs;
  const el = {
    nodeType: 1,
    localName: tag.toLowerCase(),
    id: props.id || '',
    className: props.className || '',
    start: props.start ?? 1,
    value: props.value ?? 0,
    attributes: props.attributes || {},
    style: {
      display: tag === 'a' || tag === 'span' ? 'inline' : 'block',
      visibility: 'visible',
      position: 'static',
      opacity: '1',
      listStyleType: 'decimal',
      ...style,
    },
    rect: {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    },
    parentElement: null,
    childNodes: [],
    getAttribute(name) {
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.className || null;
      return this.attributes[name] ?? null;
    },
    getBoundingClientRect() {
      return this.rect;
    },
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
    },
    get innerText() {
      return this.textContent;
    },
    matches(selectorList) {
      return selectorList.split(',').some((raw) => {
        const sel = raw.trim();
        if (!sel) return false;
        const attrMatch = sel.match(/^\[([^=\]]+)=([^\]]+)\]$/);
        if (attrMatch) return this.getAttribute(attrMatch[1]) === attrMatch[2].replace(/^["']|["']$/g, '');
        return this.localName === sel.toLowerCase();
      });
    },
    closest(selectorList) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (cur.matches(selectorList)) return cur;
      }
      return null;
    },
    querySelectorAll(selectorList) {
      const found = [];
      const visit = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType !== 1) continue;
          if (child.matches(selectorList)) found.push(child);
          visit(child);
        }
      };
      visit(this);
      return found;
    },
    querySelector(selectorList) {
      return this.querySelectorAll(selectorList)[0] ?? null;
    },
  };
  for (const child of children) {
    const node = typeof child === 'string' ? makeText(child) : child;
    node.parentElement = el;
    el.childNodes.push(node);
  }
  return el;
};

const installFakeDom = (body, { title = 'Știri Moldova', url = 'https://stiri.test/articol-1', selection = '' } = {}) => {
  const prev = {
    document: globalThis.document,
    location: globalThis.location,
    getComputedStyle: globalThis.getComputedStyle,
    getSelection: globalThis.getSelection,
    innerWidth: globalThis.innerWidth,
    innerHeight: globalThis.innerHeight,
    foundPictures: globalThis.foundPictures,
  };
  globalThis.foundPictures = [];
  globalThis.innerWidth = 1280;
  globalThis.innerHeight = 800;
  globalThis.location = { href: url };
  globalThis.getComputedStyle = (el) => el.style;
  globalThis.getSelection = () => ({ toString: () => selection });
  globalThis.document = {
    title,
    body,
    documentElement: makeElement('html', {}, [body]),
    querySelectorAll: (s) => body.querySelectorAll(s),
    querySelector: (s) => body.querySelector(s),
  };
  return () => Object.assign(globalThis, prev);
};

let restoreDom = null;
afterEach(() => {
  restoreDom?.();
  restoreDom = null;
});

test('extracts main article title, body, and in-article image while skipping buttons, captions, sidebars, and fixed chrome', () => {
  const body = makeElement('body', { rect: { left: 0, top: 0, width: 1280, height: 2000 } }, [
    makeElement('header', { className: 'site-topbar' }, [
      makeElement('nav', {}, [
        makeElement('a', {}, ['Acasă']),
        makeElement('a', {}, ['Politică']),
        makeElement('a', {}, ['Economie']),
      ]),
      makeElement('button', {}, ['Caută']),
    ]),
    makeElement('div', { className: 'cookie-banner', style: { position: 'fixed' } }, [
      makeElement('p', {}, ['Acceptă toate cookie-urile pentru o experiență mai bună.']),
      makeElement('button', {}, ['Acceptă']),
    ]),
    makeElement('header', { className: 'article-header' }, [
      makeElement('h1', {}, ['Guvernul aprobă bugetul pentru educație în 2026']),
    ]),
    makeElement('div', { className: 'layout-row', rect: { left: 80, top: 150, width: 1120, height: 1200 } }, [
      makeElement('div', { className: 'article-body', rect: { left: 200, top: 150, width: 720, height: 1000 } }, [
        makeElement('p', {}, [
          'Conform art. 1 al proiectului de lege, Ministerul Finanțelor din municipiul Chișinău va aloca fonduri suplimentare pentru modernizarea școlilor rurale din întreaga țară.',
        ]),
        makeElement('div', { className: 'share-bar' }, [
          makeElement('button', {}, ['Distribuie pe Facebook']),
          makeElement('button', {}, ['Copiază link']),
        ]),
        makeElement('figure', {}, [
          makeElement('img', {
            attributes: { alt: 'Clădirea Guvernului' },
            rect: { left: 220, top: 350, width: 640, height: 360 },
          }),
          makeElement('figcaption', {}, ['Foto: Ion Popescu / Guvernul Republicii Moldova']),
        ]),
        makeElement('p', {}, ['Sursa foto: Arhiva redacției']),
        makeElement('p', {}, [
          'Programul prevede renovarea laboratoarelor de informatică, dotarea bibliotecilor și instruirea profesorilor în utilizarea tehnologiilor locale de asistență.',
        ]),
        makeElement('div', { className: 'related-news' }, [
          makeElement('a', {}, ['Citește și: Noi burse pentru studenți']),
          makeElement('a', {}, ['Reforma transportului public']),
          makeElement('a', {}, ['Prognoza meteo pentru weekend']),
        ]),
      ]),
      makeElement('aside', { className: 'sidebar', rect: { left: 960, top: 150, width: 240, height: 800 } }, [
        makeElement('p', {}, ['Cele mai citite știri ale zilei din Moldova.']),
        makeElement('a', {}, ['Știre laterală 1']),
        makeElement('a', {}, ['Știre laterală 2']),
      ]),
    ]),
    makeElement('section', { className: 'comments' }, [
      makeElement('p', {}, ['Ion: Foarte bine, era timpul să investească în școli!']),
    ]),
    makeElement('footer', {}, ['© 2026 Portal Știri Moldova. Toate drepturile rezervate.']),
  ]);

  restoreDom = installFakeDom(body);
  const result = readPageText({ articleOnly: true });

  assert.match(result.text, /Guvernul aprobă bugetul pentru educație în 2026/);
  assert.match(result.text, /Ministerul Finanțelor/);
  assert.match(result.text, /renovarea laboratoarelor/);

  for (const noise of [
    'Acasă',
    'Caută',
    'cookie-urile',
    'Distribuie pe Facebook',
    'Foto: Ion Popescu',
    'Sursa foto:',
    'Noi burse pentru studenți',
    'Cele mai citite știri',
    'Foarte bine, era timpul',
    'Toate drepturile rezervate',
  ]) {
    assert.ok(!result.text.includes(noise), `Noise leaked into article text: ${noise}`);
  }

  const images = result.blocks.filter((b) => b.type === 'image');
  assert.equal(images.length, 1);
  assert.equal(images[0].label, 'Clădirea Guvernului');
  assert.equal(result.items[0].tag, 'h1');
});

test('reads ASP.NET WebForms <form>-wrapped government pages while skipping small newsletter/search forms', () => {
  const body = makeElement('body', { rect: { left: 0, top: 0, width: 1280, height: 1400 } }, [
    makeElement('form', { id: 'aspnetForm', rect: { left: 0, top: 0, width: 1280, height: 1400 } }, [
      makeElement('form', { className: 'search-box', rect: { left: 900, top: 10, width: 280, height: 40 } }, [
        makeElement('input', {}, []),
        makeElement('button', {}, ['Caută']),
        makeElement('span', {}, ['Caută legi în portal']),
      ]),
      makeElement('div', { className: 'law-text', rect: { left: 180, top: 100, width: 820, height: 1000 } }, [
        makeElement('h1', {}, ['Legea nr. 123 privind accesibilitatea digitală']),
        makeElement('ol', { start: 1 }, [
          makeElement('li', {}, ['Trimite cererea la primărie în termen de 10 zile.']),
          makeElement('li', {}, ['Acceptă condițiile doar după verificarea actelor oficiale.']),
        ]),
        makeElement('p', {}, ['Credit: dobânda anuală efectivă este de 8% conform regulamentului.']),
      ]),
    ]),
  ]);

  restoreDom = installFakeDom(body, { url: 'https://legis.md/cautare/getResults' });
  const result = readPageText({ articleOnly: true });

  assert.match(result.text, /Legea nr\. 123/);
  assert.match(result.text, /1\. Trimite cererea la primărie în termen de 10 zile\./);
  assert.match(result.text, /2\. Acceptă condițiile doar după verificarea actelor oficiale\./);
  assert.match(result.text, /Credit: dobânda anuală efectivă este de 8%/);
  assert.ok(!result.text.includes('Caută legi în portal'));
});

test('narrows from a multi-column Bootstrap .row wrapper down to the main article column (drops unlabeled sidebar)', () => {
  const body = makeElement('body', { rect: { left: 0, top: 0, width: 1280, height: 1400 } }, [
    makeElement('div', { className: 'row', rect: { left: 80, top: 100, width: 1120, height: 1000 } }, [
      makeElement('div', { className: 'col-md-8', rect: { left: 80, top: 100, width: 740, height: 1000 } }, [
        makeElement('h1', {}, ['Reforma transportului public din municipiul Chișinău']),
        makeElement('p', {}, [
          'Primăria a anunțat achiziționarea a cincizeci de troleibuze noi cu podea joasă, dotate cu sisteme audio pentru anunțarea stațiilor în limba română.',
        ]),
        makeElement('p', {}, [
          'Vehiculele vor circula pe rutele aglomerate începând din toamnă, reducând timpul de așteptare în orele de vârf pentru toți pasagerii.',
        ]),
      ]),
      makeElement('div', { className: 'col-md-4', rect: { left: 840, top: 100, width: 360, height: 600 } }, [
        makeElement('p', {}, ['Alte știri scurte din regiune, actualizate zilnic.']),
        makeElement('a', {}, ['Prognoza meteo pentru mâine']),
        makeElement('a', {}, ['Cursul valutar BNM azi']),
      ]),
    ]),
  ]);

  restoreDom = installFakeDom(body);
  const result = readPageText({ articleOnly: true });

  assert.match(result.text, /Reforma transportului public/);
  assert.match(result.text, /cincizeci de troleibuze noi/);
  assert.ok(!result.text.includes('Alte știri scurte'));
  assert.ok(!result.text.includes('Cursul valutar'));
});

test('picks the real full <article> even when related-news cards also use <article> tags', () => {
  const body = makeElement('body', { rect: { left: 0, top: 0, width: 1280, height: 1500 } }, [
    makeElement('article', { className: 'card', rect: { left: 40, top: 100, width: 260, height: 120 } }, [
      makeElement('a', {}, ['Știre scurtă 1']),
      makeElement('a', {}, ['Detalii']),
    ]),
    makeElement('article', { className: 'full-story', rect: { left: 320, top: 100, width: 700, height: 900 } }, [
      makeElement('h1', {}, ['Decizia Curții Constituționale privind legea energiei']),
      makeElement('p', {}, [
        'Curtea Constituțională a examinat sesizarea depusă săptămâna trecută și a stabilit că prevederile privind tarifele reglementate respectă cadrul legal național.',
      ]),
      makeElement('p', {}, [
        'Hotărârea este definitivă, nu poate fi supusă niciunei căi de atac și intră în vigoare la data adoptării oficiale în Monitorul Oficial.',
      ]),
    ]),
    makeElement('article', { className: 'card', rect: { left: 1040, top: 100, width: 200, height: 120 } }, [
      makeElement('a', {}, ['Știre scurtă 2']),
    ]),
  ]);

  restoreDom = installFakeDom(body);
  const result = readPageText({ articleOnly: true });

  assert.match(result.text, /Decizia Curții Constituționale/);
  assert.match(result.text, /Monitorul Oficial/);
  assert.ok(!result.text.includes('Știre scurtă 1'));
  assert.ok(!result.text.includes('Știre scurtă 2'));
});

test('filterPageItems keeps hero photo directly above headline, drops banners above dropped chrome, and merges text', async () => {
  const pageWithDroppedChrome = {
    title: 'Articol',
    url: 'https://stiri.test/1',
    items: [
      { id: 0, type: 'image', imageId: 0, top: 0, height: 200, label: 'Banner', hasMore: false },
      { id: 1, type: 'text', tag: 'p', text: 'Meniu rapid' },
      { id: 2, type: 'text', tag: 'h1', text: 'Titlu principal' },
      { id: 3, type: 'text', tag: 'p', text: 'Primul paragraf al articolului.' },
      { id: 4, type: 'image', imageId: 1, top: 0, height: 300, label: 'Grafic', hasMore: false },
      { id: 5, type: 'text', tag: 'p', text: 'Al doilea paragraf al articolului.' },
      { id: 6, type: 'text', tag: 'p', text: 'Abonează-te pe Telegram pentru știri noi!' },
      { id: 7, type: 'image', imageId: 2, top: 0, height: 150, label: 'Promo', hasMore: false },
    ],
  };

  const result = await filterPageItems(pageWithDroppedChrome, {
    extract: async () => ({ keep_ids: [2, 3, 5], used_ai: true }),
  });

  assert.equal(result.usedAi, true);
  assert.equal(result.droppedCount, 2);
  assert.deepEqual(result.blocks, [
    { type: 'text', text: 'Titlu principal\n\nPrimul paragraf al articolului.' },
    { type: 'image', id: 1, top: 0, height: 300, label: 'Grafic', hasMore: false },
    { type: 'text', text: 'Al doilea paragraf al articolului.' },
  ]);

  // Hero photo directly above H1 (no dropped text before H1) must be kept.
  const pageWithHero = {
    title: 'Articol',
    url: 'https://stiri.test/2',
    items: [
      { id: 0, type: 'image', imageId: 9, top: 0, height: 320, label: 'Foto principală', hasMore: false },
      { id: 1, type: 'text', tag: 'h1', text: 'Titlu articol' },
      { id: 2, type: 'text', tag: 'p', text: 'Conținut articol.' },
    ],
  };
  const heroResult = await filterPageItems(pageWithHero, {
    extract: async () => ({ keep_ids: [1, 2], used_ai: true }),
  });
  assert.equal(heroResult.blocks[0].type, 'image');
  assert.equal(heroResult.blocks[0].label, 'Foto principală');
});

test('filterPageItems falls back cleanly to DOM blocks when /api/extract fails', async () => {
  const items = [
    { id: 0, type: 'text', tag: 'h1', text: 'Titlu' },
    { id: 1, type: 'text', tag: 'p', text: 'Text valid.' },
  ];
  const page = { title: 'T', url: 'https://a.test', items, blocks: mergeItemsToBlocks(items) };

  const result = await filterPageItems(page, {
    extract: async () => {
      throw new Error('offline');
    },
  });

  assert.equal(result.usedAi, false);
  assert.equal(result.droppedCount, 0);
  assert.equal(result.text, 'Titlu\n\nText valid.');
});

test('PagePlayer runs AI filter inside offscreen lifecycle, cancels on pause, and caches across bad-words toggle', async () => {
  const preparedTexts = [];
  let filterCalls = 0;
  let resolveFilter;
  const states = [];

  const audio = {
    playbackRate: 1,
    src: '',
    pause() {},
    play: async () => {},
    addEventListener() {},
    removeEventListener() {},
  };

  const player = new PagePlayer({
    prepare: async (text) => {
      preparedTexts.push(text);
      return [{ id: 0, original: text, normalized: text, changes: [] }];
    },
    speak: async () => new Blob(),
    filter: async () => {
      filterCalls += 1;
      return new Promise((resolve) => {
        resolveFilter = resolve;
      });
    },
    onChange: (state) => states.push(state.status),
    audio,
  });

  const page = {
    key: '1 https://stiri.test/a article',
    articleOnly: true,
    selection: '',
    items: [
      { id: 0, type: 'text', tag: 'h1', text: 'Titlu' },
      { id: 1, type: 'text', tag: 'p', text: 'Text curat.' },
    ],
    blocks: [{ type: 'text', text: 'Titlu\n\nText curat.\n\nZgomot' }],
  };

  // 1) Pausing while filter is in-flight cancels playback cleanly.
  const cancelledOpen = player.open(page, { filterBadWords: true, speed: 1 });
  assert.equal(player.state.status, 'preparing');
  player.pause();
  resolveFilter({ blocks: [{ type: 'text', text: 'Titlu\n\nText curat.' }] });
  await cancelledOpen;
  assert.equal(preparedTexts.length, 0);

  // 2) Normal open filters once; toggling bad-words reuses filtered blocks without calling filter again.
  const openPromise = player.open(page, { filterBadWords: true, speed: 1 });
  resolveFilter({ blocks: [{ type: 'text', text: 'Titlu\n\nText curat.' }] });
  await openPromise;
  assert.equal(filterCalls, 2);
  assert.deepEqual(preparedTexts, ['Titlu\n\nText curat.']);

  await player.setFilterBadWords(false);
  assert.equal(filterCalls, 2, 'must not re-run AI filter when toggling bad-words');
  assert.deepEqual(preparedTexts, ['Titlu\n\nText curat.', 'Titlu\n\nText curat.']);
});
