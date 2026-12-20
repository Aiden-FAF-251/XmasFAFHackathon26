import re
from datetime import date

from num2words import num2words

from .resources import load

RO = load("ro.json")
DATE = r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})"
NUMBER = r"(?:\d{1,3}(?:[. \u00a0]\d{3})+|\d+)(?:[,.]\d+)?"
ROMAN = r"(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})"

# "ora 14:30". A dot, or an hour with one digit, needs a cue: "14.30" may be a number, "3:16" a Bible verse.
_HOUR = r"(?:[01]?\d|2[0-4])"
_CLOCK = _HOUR + r"[:.][0-5]\d(?!\w|[:.,]\d)"
_RANGE = r"\s*[-–]\s*"
TIME = (
    rf"(?:(?:(?<=\bora )|(?<=\borele )){_CLOCK}(?:{_RANGE}{_CLOCK})?"
    rf"|(?:(?<=\bla )|(?=\d\d)|(?=\d:\d\d{_RANGE}\d\d?:\d\d)){_HOUR}:[0-5]\d(?!\w|[:.,]\d))"
)
# Phone numbers: any with "tel." before it, else only "+373..." and nine digits that start with 0.
PHONE_LABEL = r"(?:tel(?:\.|efon(?:ul)?\b)|mob\.|fax(?:ul)?\b)[ \t\u00a0]{0,3}:?[ \t\u00a0]{0,3}"
_PHONE_END = r"(?![\s-]?\d|\w|\s*(?:%|(?:de|lei|MDL|EUR|USD)\b))"
PHONE = (
    rf"(?:\+373(?:[ \u00a0-]?\(?\d{{1,8}}\)?){{1,5}}|\(?0\d\d\)?[ \u00a0.-]?(?:\d{{3}}[ \u00a0.-]?\d{{3}}|\d\d[ \u00a0.-]\d\d[ \u00a0.-]\d\d)){_PHONE_END}"
)
LABELLED_PHONE = rf"{PHONE_LABEL}(?!{DATE})(?:{PHONE}|(?=(?:\D?\d){{5}})\d{{1,9}}(?:[ \u00a0-]\d{{2,4}}){{0,5}}{_PHONE_END})"


def say(n):
    return num2words(n, lang="ro")


def count(n, singular, plural):
    if n == 1:
        return "un " + singular
    prefix = say(n)
    link = " de " if needs_de(n) else " "
    # "o sută un lei", but "douăzeci și unu de lei"
    if link == " " and prefix.endswith(" unu"):
        prefix = prefix.removesuffix("unu") + "un"
    return prefix + link + plural


def spoken_date(raw):
    parts = re.split(r"[./-]", raw)
    if len(parts[0]) == 4:
        parts.reverse()
    day, month, year = map(int, parts)
    try:
        date(year, month, day)
    except ValueError:
        return raw
    first = "întâi" if day == 1 else say(day)
    return f"{first} {RO['months'][month-1]} {say(year)}"


def spoken_hour(n):
    """Hours and minutes are feminine: "ora două", "ora douăsprezece"."""
    if n == 12:
        return "douăsprezece"
    words = say(n)
    return words.removesuffix("doi") + "două" if words.endswith("doi") else words


def spoken_time(raw):
    """Read "14:30" as "paisprezece și treizeci" and leave out the minutes of a full hour."""
    def convert(match):
        hour, minute = int(match[1]), int(match[2])
        return spoken_hour(hour) + (" și " + spoken_hour(minute) if minute else "")
    return re.sub(r"(\d{1,2})[:.](\d\d)", convert, raw)


def phone_groups(raw):
    """Split a phone number as people say it: "+37369123456" gives 373, 69, 123, 456."""
    groups = []
    for digits in re.findall(r"\d+", re.sub(r"\+373", "373 ", raw)):
        size = 2 if len(digits) == 4 else 3
        first = len(digits) % size or size
        groups.append(digits[:first])
        groups.extend(digits[i:i+size] for i in range(first, len(digits), size))
    return groups


def spoken_phone(raw):
    spoken = []
    for group in phone_groups(raw):
        rest = group.lstrip("0")
        words = ["zero"] * (len(group) - len(rest)) + ([say(int(rest))] if rest else [])
        spoken.append(" ".join(words))
    # The commas make the voice pause between the groups.
    return ("plus " if "+" in raw else "") + ", ".join(spoken)


def split_number(raw):
    """Return the digits before and after the decimal mark: "1.250,5" gives ("1250", "5")."""
    cleaned = re.sub(r"[ \u00a0]", "", raw)
    cleaned = re.sub(r"\.(?=\d{3}(?:[.,]|$))", "", cleaned)
    whole, _, fraction = cleaned.replace(",", ".").partition(".")
    return whole, fraction


def needs_de(n):
    """Romanian puts "de" after 20 and more, except for 101-119, 1001-1019 and so on."""
    return n >= 20 and n % 100 not in range(1, 20)


def spoken_number(raw, unit=""):
    whole, fraction = split_number(raw)
    if len(whole) > 15 or len(fraction) > 12:
        return raw + (" " + unit if unit else "")
    n = int(whole)
    unit = unit.upper()
    if unit in RO["currency"] and len(fraction) <= 2:
        one, many, sub, subs = RO["currency"][unit]
        cents = int(fraction.ljust(2, "0"))
        result = count(n, one, many)
        return result + (" și " + count(cents, sub, subs) if cents else "")
    result = say(n)
    if fraction:
        result += " virgulă " + " ".join(say(int(c)) for c in fraction)
    if unit == "%":
        return result + " la sută"
    if unit in RO["currency"]:
        return result + " " + RO["currency"][unit][1]
    return result


def spoken_roman(raw):
    values = dict(zip("IVXLCDM", [1, 5, 10, 50, 100, 500, 1000]))
    total = previous = 0
    for char in reversed(raw):
        value = values[char]
        total += -value if value < previous else value
        previous = value
    return say(total)
