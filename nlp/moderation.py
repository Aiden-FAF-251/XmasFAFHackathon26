"""Local word classifier. No page text is retained in the model."""
import re
import unicodedata
from functools import lru_cache

from .resources import read

TOKEN = r"(?<!\w)[^\W\d_](?:[\u200b-\u200d\u00ad*#_@!$]{0,3}[^\W_]){1,39}[@$]?(?!\w)"
MASKED = (r"(?<!\w)(?:[^\W\d_](?:[ \t][^\W\d_]){2,12}(?![-*_#])"
          r"|(?:[^\W\d_][.*_-]){2,}[^\W\d_]"
          r"|[^\W\d_]+(?:[-*#_][^\W\d_]){2,12})(?!\w)")
CYR = str.maketrans("01346@!aceiopxykmtbuі", "оизчбаиасеиорхукмтвуи")
LAT = str.maketrans("01345@$!асеіорхукмт", "oieasasiaceiopxykmt")
WILDCARD = re.compile(r"(?:ass|(?:на|по|не|ни|до)?[хx][*#]+[йи]|бл[@*#]+(?:дь|ть|ь|я)|п[*#]+зд(?:а|ец|у|ы)|п[*#]{2}да|су[*#]а|с[*#]ка|[её][*#]ать|p[*#]la|p[*#]{2}a|piz[*#]a|p[*#]zda|m[*#]ie|f[*#]{1,2}ck|f[*#]{2}k|sh[*#]t|b[*#]tch)", re.I)


def fold(word):
    word = unicodedata.normalize("NFD", word.casefold())
    cyr = len(re.findall("[а-яі]", word))
    latin = len(re.findall("[a-z]", word))
    word = word.translate(CYR if cyr and cyr >= latin else LAT)
    return re.sub(r"(.)\1+", r"\1", "".join(c for c in word if c.isalpha() or c.isdigit()))


def training_forms():
    # Inflect before folding. Removing accents changes й to и and collapses ии.
    for w in read("moderation.txt").splitlines():
        if not w:
            continue
        yield w
        if w.endswith(("ый", "ий")) and len(w) >= 5:
            suffixes = ("ая","ое","ую","ого","ому","ом","ой","ою")
            suffixes += ("ие","им","ими","их") if w.endswith("ий") else ("ые","ым","ыми","ых")
            for suffix in suffixes:
                yield w[:-2]+suffix
        if w.endswith(("ебал","ёбал","осрал","издел","издил","банул","изданул")):
            for suffix in ("а","о","и","ся","ась","ись"):
                yield w+suffix
        if w.endswith(("ебался","ёбался","осрался")):
            for suffix in ("а","о","и","ась","ись"):
                yield w[:-2]+suffix
        if w.endswith(("giu","giuț")):
            for suffix in ("i","ii","ilor"):
                yield w.removesuffix("u")+suffix
        if w.endswith(("ar","ist","oc","ac")):
            for suffix in ("ule","i","ilor","ului"):
                yield w+suffix


@lru_cache(maxsize=1)
def model():
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline

    positive = {fold(w) for w in training_forms()}
    # Only counts from the training part of Wikipedia are used for background words.
    normal = set()
    for row in read("contexts.tsv").splitlines():
        if int(row.split("\t")[0]) % 5:
            normal.update(fold(w) for w in re.findall(r"[^\W\d_]{4,}", row))
    normal.update("мандат команда учебник бляха рубля страхуй мандарин кухня сукно хулиган мебель хлеб собака cacao curat cum pulover scurt municipal facultate".split())
    negative = sorted(normal - positive)
    clf = make_pipeline(TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4)),
                        LogisticRegression(C=6, class_weight="balanced", max_iter=150))
    clf.fit(sorted(positive) + negative, [1]*len(positive) + [0]*len(negative))
    return clf, positive


def candidates(examples):
    """Only generate inflections, never append arbitrary alphabet characters."""
    forms = set(examples)
    for w in examples:
        if len(w) < 4:
            continue
        if w.endswith(("ак", "ок", "ик", "ор", "ан", "ос", "он", "ас", "еб", "ол", "юк", "ер")):
            forms.update(w+s for s in ("а","у","ом","е","ов","ам","ами","ах","и","ы"))
        if w.endswith("ала"):
            forms.update(w[:-1]+s for s in ("о","и","ись","ась"))
        if w.endswith(("ist","ar","os","oc","ac","an","at","ut")):
            forms.update(w+s for s in ("ul","ului","ule","ilor","i"))
    return forms


@lru_cache(maxsize=1)
def vocabulary():
    clf, examples = model()
    variants = sorted(candidates(examples) - examples)
    accepted = set(examples)
    if variants:
        scores = clf.predict_proba(variants)[:, 1]
        accepted.update(w for w, p in zip(variants, scores) if p >= 0.86)
    return accepted


def detect(tokens):
    if not tokens:
        return set()
    return vocabulary().intersection(fold(w) for w in tokens)
