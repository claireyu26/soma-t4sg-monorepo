import pytest

from ingest.rules.names import clean_full_name, clean_name_parts, name_key, preclean, smart_case


def test_last_comma_first_is_reordered():
    r = clean_full_name("RIVERA, jordan")
    assert (r.first, r.last) == ("Jordan", "Rivera")
    assert r.flags == ["name_reordered"]


def test_first_last_splits_on_last_space_without_flags():
    r = clean_full_name("Jordan Rivera")
    assert (r.first, r.last, r.flags) == ("Jordan", "Rivera", [])


@pytest.mark.parametrize(
    "raw, first, last",
    [("Mateo Pires Barbosa", "Mateo", "Pires Barbosa"), ("Daniela Vaz Correia", "Daniela", "Vaz Correia"),
     ("Mary Ann Smith", "Mary", "Ann Smith")],
)
def test_three_words_no_comma_is_a_flagged_guess(raw, first, last):
    # Real rosters: 3-word names are mostly two surnames, so the first word is the first name.
    r = clean_full_name(raw)
    assert (r.first, r.last) == (first, last)
    assert "name_split_guess" in r.flags


@pytest.mark.parametrize(
    "raw, last",
    [("JOSE DE LA CRUZ", "De La Cruz"), ("Tomas Dos Santos", "Dos Santos"), ("Owen Saint Germain", "Saint Germain"),
     ("Kenley St Fort", "St Fort")],
)
def test_particles_make_the_split_certain(raw, last):
    r = clean_full_name(raw)
    assert r.last == last
    assert "name_split_guess" not in r.flags


@pytest.mark.parametrize(
    "raw, first, last",
    [("Gerald (Gus) Whitman III", "Gerald", "Whitman III"), ('Robert "Bobby" Smith', "Robert", "Smith"),
     ("Marisol (Mari) Ortega Lima", "Marisol", "Ortega Lima")],
)
def test_nickname_in_parentheses_is_taken_out_and_flagged(raw, first, last):
    r = clean_full_name(raw)
    assert (r.first, r.last) == (first, last)
    assert "name_nickname_in_parens" in r.flags
    assert "name_nickname_in_parens" in clean_name_parts("Desmond (DJ)", "Halloway").flags


def test_suffix_attaches_to_last_name_without_guess():
    r = clean_full_name("Jordan Rivera Jr.")
    assert (r.first, r.last, r.flags) == ("Jordan", "Rivera Jr.", [])
    assert clean_full_name("Paul Moreira Junior ").last == "Moreira Junior"
    r = clean_full_name("Rivera Jr., Jordan")
    assert (r.first, r.last, r.flags) == ("Jordan", "Rivera Jr.", ["name_reordered"])


def test_trailing_periods_kept_only_for_initials_and_suffixes():
    assert clean_name_parts("Jordan M.", "Rivera").first == "Jordan M."
    r = clean_full_name("Rivera, Jordan.")
    assert (r.first, r.last) == ("Jordan", "Rivera")
    assert "name_chars_removed" in r.flags


@pytest.mark.parametrize(
    "raw, first, last",
    [
        ("Rivera, Jordan*", "Jordan", "Rivera"),
        ("1. Jordan Rivera", "Jordan", "Rivera"),
        ("Rivera, Jordan,", "Jordan", "Rivera"),
        ("  Rivera ,,  Jordan  ", "Jordan", "Rivera"),
        ("#12 Jordan Rivera", "Jordan", "Rivera"),
    ],
)
def test_stray_characters_removed(raw, first, last):
    r = clean_full_name(raw)
    assert (r.first, r.last) == (first, last)


def test_stray_characters_are_flagged_but_whitespace_alone_is_not():
    assert "name_chars_removed" in clean_full_name("Rivera, Jordan*").flags
    assert "name_chars_removed" in clean_full_name("1. Jordan Rivera").flags
    assert "name_chars_removed" not in clean_full_name("  Jordan   Rivera ").flags


def test_last_first_order_option_for_comma_less_formats():
    r = clean_full_name("RIVERA JORDAN", order="last_first")
    assert (r.first, r.last) == ("Jordan", "Rivera")
    assert r.flags == ["name_reordered"]


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("o'brien", "O'Brien"),
        ("O'BRIEN", "O'Brien"),
        ("mary-kate", "Mary-Kate"),
        ("SMITH-JONES", "Smith-Jones"),
        ("MCCARTHY", "McCarthy"),
        ("d'angelo", "D'Angelo"),
        ("rivera iii", "Rivera III"),
        ("JOSÉ", "José"),
    ],
)
def test_title_case_keeps_hyphens_and_apostrophes(raw, expected):
    assert smart_case(raw) == expected


@pytest.mark.parametrize("name", ["McDonald", "DeShawn", "LeBron", "MacKenzie", "Ke'shawn"])
def test_mixed_case_is_left_as_written(name):
    assert smart_case(name) == name


def test_curly_apostrophes_are_normalized():
    r = clean_full_name("O’Brien, Kayla")
    assert r.last == "O'Brien"


def test_separate_columns_are_cleaned_not_split():
    r = clean_name_parts("  jordan ", "RIVERA*")
    assert (r.first, r.last) == ("Jordan", "Rivera")
    assert r.flags == ["name_chars_removed"]


def test_one_word_name_has_no_last_name():
    r = clean_full_name("Jordan")
    assert (r.first, r.last) == ("Jordan", "")


def test_name_key_lowercase_no_accents_or_punctuation():
    assert name_key("José", "O'Brien") == "jose obrien"
    assert name_key("Inês", "Smith-Jones") == "ines smith jones"
    assert name_key("Jordan", "Rivera Jr") == "jordan rivera jr"
    assert name_key("Ana María", "Gonçalves") == "ana maria goncalves"


def test_nicknames_are_not_changed():
    assert clean_full_name("Mike Smith").first == "Mike"


def test_preclean_reports_changes():
    assert preclean("Rivera, Jordan") == ("Rivera, Jordan", False)
    assert preclean("Rivera, Jordan **")[1] is True
