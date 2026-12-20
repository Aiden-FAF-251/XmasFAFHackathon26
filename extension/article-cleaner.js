const MAX_EXTRACT_BLOCKS = 400; // cap payload sent to /api/extract on huge pages

/**
 * Merges consecutive text items into PagePlayer-compatible blocks so /api/prepare
 * is called once per text section instead of once per paragraph.
 *
 * @param {Array<{type: 'text', text: string} | {type: 'image', imageId?: number, id?: number, top: number, height: number, label: string, hasMore: boolean}>} items
 * @returns {Array<{type: 'text', text: string} | {type: 'image', id: number, top: number, height: number, label: string, hasMore: boolean}>}
 */
export const mergeItemsToBlocks = (items) => {
  const blocks = [];
  for (const item of items) {
    if (item.type === 'image') {
      blocks.push({
        type: 'image',
        id: item.imageId ?? item.id,
        top: item.top,
        height: item.height,
        label: item.label,
        hasMore: item.hasMore,
      });
    } else if (item.type === 'text' && item.text?.trim()) {
      if (blocks.at(-1)?.type === 'text') blocks.at(-1).text += `\n\n${item.text}`;
      else blocks.push({ type: 'text', text: item.text });
    }
  }
  return blocks;
};

/**
 * Runs Layer 2 (backend heuristic + local Gemma 4 block classifier) on the items
 * extracted by content.js, keeping verbatim text and falling back safely on any error.
 *
 * @param {{url?: string, title?: string, text?: string, items?: object[], blocks?: object[]}} page
 * @param {{extract: (payload: object) => Promise<{keep_ids: number[], used_ai?: boolean}>, useAi?: boolean}} options
 * @returns {Promise<{blocks: object[], text: string, usedAi: boolean, droppedCount: number}>}
 */
export const filterPageItems = async (page, { extract, useAi = true }) => {
  const items = Array.isArray(page.items) ? page.items : [];
  const textItems = items.filter((item) => item.type === 'text' && item.text?.trim());
  if (textItems.length < 2) {
    const blocks = page.blocks ?? mergeItemsToBlocks(items);
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    return { blocks, text, usedAi: false, droppedCount: 0 };
  }

  // Send compact block objects; any tail blocks past MAX_EXTRACT_BLOCKS are preserved as-is.
  const sent = textItems.slice(0, MAX_EXTRACT_BLOCKS);
  const overflowIds = new Set(textItems.slice(MAX_EXTRACT_BLOCKS).map((item) => item.id));

  let keepSet = null;
  let usedAi = false;
  try {
    const result = await extract({
      title: page.title || '',
      url: page.url || '',
      blocks: sent.map(({ id, tag, text }) => ({ id, tag: tag || 'p', text })),
      useAi,
    });
    if (Array.isArray(result?.keep_ids) && result.keep_ids.length > 0) {
      keepSet = new Set([...result.keep_ids, ...overflowIds]);
      usedAi = Boolean(result.used_ai);
    }
  } catch (error) {
    // Graceful fallback: Layer 1 DOM extraction already cleaned most noise.
    console.warn('AI article filter unavailable, using DOM extraction:', error);
  }

  if (!keepSet) {
    const blocks = page.blocks ?? mergeItemsToBlocks(items);
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    return { blocks, text, usedAi: false, droppedCount: 0 };
  }

  // Keep images inside the kept text span, plus a hero image directly above the headline
  // (as long as no dropped noise text sits between the hero image and the headline).
  const firstKeptPos = items.findIndex((item) => item.type === 'text' && keepSet.has(item.id));
  const lastKeptPos = items.findLastIndex((item) => item.type === 'text' && keepSet.has(item.id));
  const lastDroppedBeforeStart = items.findLastIndex(
    (item, idx) => idx < firstKeptPos && item.type === 'text' && !keepSet.has(item.id),
  );
  const imageStartPos = lastDroppedBeforeStart >= 0 ? firstKeptPos : 0;

  const keptItems = items.filter((item, idx) => {
    if (item.type === 'text') return keepSet.has(item.id);
    if (item.type === 'image') return firstKeptPos >= 0 && idx >= imageStartPos && idx <= lastKeptPos;
    return false;
  });

  const blocks = mergeItemsToBlocks(keptItems);
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
  const keptTextCount = keptItems.filter((item) => item.type === 'text').length;
  return {
    blocks,
    text,
    usedAi,
    droppedCount: Math.max(0, textItems.length - keptTextCount),
  };
};
