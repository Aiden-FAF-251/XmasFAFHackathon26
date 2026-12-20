import re
from datetime import date

from num2words import num2words

from .resources import load

RO = load("ro.json")
DATE = r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})"
NUMBER = r"(?:\d{1,3}(?:[. \u00a0]\d{3})+|\d+)(?:[,.]\d+)?"
ROMAN = r"(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})"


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
