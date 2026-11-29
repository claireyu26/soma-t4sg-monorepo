from pathlib import Path

import pytest

from ingest.configs import ConfigError, load_config, load_configs, match_by_file_name
from ingest.pipeline import DEFAULT_CONFIGS


def write(tmp_path: Path, text: str, name: str = "fmt.toml") -> Path:
    p = tmp_path / name
    p.write_text(text, encoding="utf-8")
    return p


def test_shipped_configs_load():
    names = {c.name for c in load_configs(DEFAULT_CONFIGS)}
    assert {"bellingham", "brockton_sdg", "boston_special_games", "bico_bowling"} <= names


def test_configs_are_optional(tmp_path):
    assert load_configs(tmp_path / "does-not-exist") == []
    assert load_configs(tmp_path) == []


def test_minimal_config(tmp_path):
    cfg = load_config(write(tmp_path, '[match]\nfile_patterns = ["*lakeside*"]\n'))
    assert cfg.name == "fmt"
    assert cfg.columns == {} and cfg.defaults == {} and cfg.district == ""


def test_full_config(tmp_path):
    cfg = load_config(write(tmp_path, '''
name = "lakeside"
district = "Lakeside"
[match]
file_patterns = ["lakeside*"]
[read]
sheet = "Roster"
header_row = 3
[columns]
dob = ["Birthday Info"]
[defaults]
school = "LHS"
event = "Bocce"
role = "Athlete"
[options]
name_order = "last_first"
dob_1031_is_placeholder = true
[value_maps.role]
S = "Athlete"
[value_maps.grade]
"Post-grad" = "12+"
'''))
    assert (cfg.name, cfg.district, cfg.sheet, cfg.header_row) == ("lakeside", "Lakeside", "Roster", 3)
    assert cfg.columns == {"dob": ["Birthday Info"]}
    assert cfg.value_maps == {"role": {"s": "Athlete"}, "grade": {"post-grad": "12+"}}
    assert cfg.name_order == "last_first" and cfg.dob_1031_is_placeholder


@pytest.mark.parametrize(
    "text, message",
    [
        ('[columns]\nfull_name = "N"\n', "file_patterns is required"),
        ('[match]\nfile_patterns = ["x"]\n[columns]\nshoe = "Shoe"\n', "unknown field"),
        ('colour = "red"\n[match]\nfile_patterns = ["x"]\n', "unknown setting"),
        ('[match]\nfile_patterns = ["x"]\n[value_maps.role]\nP = "Partner"\n', "isn't one of"),
        ('[match]\nfile_patterns = ["x"]\n[defaults]\nrole = "Coach"\n', "must be Athlete or Unified Partner"),
        ('[match]\nfile_patterns = ["x"]\n[options]\nname_order = "sideways"\n', "name_order"),
        ("[match\n", "not valid TOML"),
    ],
)
def test_bad_configs_give_clear_errors(tmp_path, text, message):
    with pytest.raises(ConfigError, match=message):
        load_config(write(tmp_path, text))


def test_match_by_file_name_is_case_insensitive():
    configs = load_configs(DEFAULT_CONFIGS)
    assert match_by_file_name("Bellingham_Fall_2026.XLSX", configs).name == "bellingham"
    assert match_by_file_name("Brockton SDG.xlsx", configs).name == "brockton_sdg"
    assert match_by_file_name("random.xlsx", configs) is None


def test_two_configs_claiming_one_file_is_an_error(tmp_path):
    write(tmp_path, '[match]\nfile_patterns = ["*roster*"]\n', "a.toml")
    write(tmp_path, '[match]\nfile_patterns = ["*.xlsx"]\n', "b.toml")
    with pytest.raises(ConfigError, match="more than one config"):
        match_by_file_name("roster.xlsx", load_configs(tmp_path))
