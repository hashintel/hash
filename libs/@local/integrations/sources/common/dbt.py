"""Writes the dbt project that makes a vendor's entities and links from its tables.

The `types` block of `vendor.yaml` says which table an entity type is read from, which column
holds which property, and which reference is which link. This step writes the same facts as a
dbt project: a model per entity type and per link, each with the declaration that the
`hash_projection` package reads, and the lists and outputs that the package asks for. The
project is stored nowhere in this folder. It is written again whenever it is needed, so it
cannot fall behind the block.

Every model reads a staging model, and only a staging model reads a table of the source file.
"""

import argparse
import sys
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from common import entity_types
from common.source_file import Indented
from common.vendor import Vendor

# The data type of a property type that a block uses and does not define. The declaration of a
# column has to state it, and the block states it only for a property type of its own.
REUSED = {
    "https://hash.ai/@h/types/property-type/title/v/1": (
        "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1"
    ),
    "https://hash.ai/@h/types/property-type/email/v/1": (
        "https://hash.ai/@h/types/data-type/email/v/1"
    ),
}

PROJECT = """\
name: {name}
version: "1.0.0"
profile: hash_graph
info_schema:
  version: 1
models:
  {name}:
    +materialized: table
    outputs:
      +schema: gold
      +tags: [gold]
"""

# dbt would name the schema of the outputs after the profile's schema and `gold` together.
SCHEMA_NAME = """\
{% macro generate_schema_name(custom_schema_name, node) -%}
    {{ custom_schema_name if custom_schema_name else target.schema }}
{%- endmacro %}
"""

# The schema that holds the tables of the source file is chosen where the project runs.
SOURCES = """\
sources:
  - name: {name}
    schema: "{{{{ env_var('HASH_DBT_BRONZE_SCHEMA', 'bronze') }}}}"
    tables:
{tables}"""


def name_of(url: str) -> str:
    """Return the name a model has for the type at `url`: `workflow_state` for workflow-state."""
    return url.split("/")[-3].replace("-", "_")


def quoted(column: str) -> str:
    """Return `column` as SQL names it. A column can have the name of a keyword, as `user`."""
    return f'"{column}"'


def selected(columns: list[str]) -> str:
    """Return the lines of a SELECT that names `columns`, one to a line."""
    return ",\n".join(f"    {column}" for column in columns)


@dataclass(frozen=True)
class Model:
    """A model of the project: the query that makes its rows, and what its rows are mapped to.

    `mapping` is what the package reads of the model, and `columns` what it reads of a column.
    A staging model has neither.
    """

    name: str
    sql: str
    mapping: dict = field(default_factory=dict)
    columns: dict[str, dict] = field(default_factory=dict)

    def declaration(self) -> dict:
        """Return the model's entry of a dbt properties file."""
        return {
            "name": self.name,
            "config": {"meta": {"hash": self.mapping}},
            **(
                {
                    "columns": [
                        {"name": column, "config": {"meta": {"hash": mapped}}}
                        for column, mapped in self.columns.items()
                    ]
                }
                if self.columns
                else {}
            ),
        }


def staging_model(vendor: str, table: dict, read: set[str]) -> Model:
    """Return the model that reads `table` of the source file.

    It has the columns of `read`, which are the ones the block names, in the table's order.
    """
    return Model(
        name=f"stg_{table['name']}",
        sql=(
            "SELECT\n"
            + selected([quoted(column) for column in table["columns"] if column in read])
            + f"\nFROM {{{{ source('{vendor}', '{table['name']}') }}}}\n"
        ),
    )


def entity_model(url: str, entity_type: dict, data_types: dict[str, str]) -> Model:
    """Return the model whose rows are the entities of the type at `url`.

    `data_types` has the data type of every property type the block uses.
    """
    return Model(
        name=name_of(url),
        sql=f"SELECT *\nFROM {{{{ ref('stg_{entity_type['table']}') }}}}\n",
        mapping={"kind": "entity", "entity_type": url, "identity": entity_type["key"]},
        columns={
            column: {"property_type": property_type, "data_type": data_types[property_type]}
            for property_type, column in entity_type["properties"].items()
        },
    )


def referenced_columns(table: dict, columns: list[str], referenced_table: str) -> list[str]:
    """Return the columns of `referenced_table` that `columns` of `table` hold the values of."""
    return next(
        reference["referenced_columns"]
        for reference in table["x-references"]
        if reference["columns"] == columns and reference["referenced_table"] == referenced_table
    )


def joined(left: str, columns: list[str], right: str, referenced: list[str]) -> str:
    """Return the condition that the `columns` of `left` are the `referenced` ones of `right`."""
    return " AND ".join(
        f"{left}.{quoted(column)} = {right}.{quoted(other)}"
        for column, other in zip(columns, referenced, strict=True)
    )


def link_model(url: str, link: dict, entity_types_of: dict, tables: dict[str, dict]) -> Model:
    """Return the model whose rows are the links `link` of the entity type at `url`.

    A row has the key of the entity as `left_…` and the key of the entity it links to as
    `right_…`. Both come from the models of the two entity types, so a link whose other end is
    not collected has no row. Where the reference names a column that is not the key, as a
    GitHub comment names its issue by the issue's address, the join finds the key.

    A link to the entity type itself has no row from an entity to itself. A Slack message that
    starts a thread names itself as the thread, and that says nothing about it.
    """
    entity_type, target = entity_types_of[url], entity_types_of[link["to"]]
    source_model, target_model = name_of(url), name_of(link["to"])
    if "table" in link:
        between = tables[link["table"]]
        left = referenced_columns(between, [link["left"]], entity_type["table"])
        right = referenced_columns(between, [link["right"]], target["table"])
        relation = (
            f"FROM {{{{ ref('stg_{link['table']}') }}}} AS link\n"
            f"INNER JOIN {{{{ ref('{source_model}') }}}} AS source\n"
            f"    ON {joined('link', [link['left']], 'source', left)}\n"
            f"INNER JOIN {{{{ ref('{target_model}') }}}} AS target\n"
            f"    ON {joined('link', [link['right']], 'target', right)}\n"
        )
    else:
        columns = link.get("columns", [link.get("column")])
        referenced = referenced_columns(tables[entity_type["table"]], columns, target["table"])
        relation = (
            f"FROM {{{{ ref('{source_model}') }}}} AS source\n"
            f"INNER JOIN {{{{ ref('{target_model}') }}}} AS target\n"
            f"    ON {joined('source', columns, 'target', referenced)}\n"
        )
    if url == link["to"]:
        key = entity_type["key"]
        relation += f"WHERE NOT ({joined('source', key, 'target', key)})\n"
    keys = [
        *(
            f"source.{quoted(column)} AS {quoted(f'left_{column}')}"
            for column in entity_type["key"]
        ),
        *(f"target.{quoted(column)} AS {quoted(f'right_{column}')}" for column in target["key"]),
    ]
    return Model(
        name=link_name(url, link),
        sql=f"SELECT\n{selected(keys)}\n{relation}",
        mapping={
            "kind": "link",
            "entity_type": link["type"],
            "left": {
                "entity_type": url,
                "identity": [f"left_{column}" for column in entity_type["key"]],
            },
            "right": {
                "entity_type": link["to"],
                "identity": [f"right_{column}" for column in target["key"]],
            },
        },
    )


def link_name(url: str, link: dict) -> str:
    """Return the name of the model of `link` of the entity type at `url`.

    It names both ends, because one link type can lead to several entity types.
    """
    return f"{name_of(url)}__{name_of(link['type'])}__{name_of(link['to'])}"


def read_columns(block: dict) -> dict[str, set[str]]:
    """Return the columns that the block names of each table it reads."""
    read: dict[str, set[str]] = {}
    for entity_type in block["entity_types"].values():
        columns = read.setdefault(entity_type["table"], set())
        columns.update(entity_type["key"], entity_type["properties"].values())
        for link in entity_type.get("links", []):
            if "table" in link:
                read.setdefault(link["table"], set()).update([link["left"], link["right"]])
            else:
                columns.update(link.get("columns", [link.get("column")]))
    return read


def listed(kind: str, models: list[Model]) -> str:
    """Return the model that hands the package the models of `kind`: `entity` or `link`."""
    if not models:
        return f"{{{{ hash_projection.graph_output('{kind}', []) }}}}\n"
    names = "".join(f"    '{model.name}',\n" for model in models)
    return f"{{{{ hash_projection.graph_output('{kind}', [\n{names}]) }}}}\n"


@dataclass(frozen=True)
class Project:
    """The dbt project of a vendor: its models, by what the package takes each for."""

    vendor: str
    source: str
    tables: list[str]
    staging: list[Model]
    entities: list[Model]
    links: list[Model]

    @classmethod
    def of(cls, vendor: str, source: str, block: dict, spec: dict) -> Project:
        """Return the project of `vendor` for the `types` block and the source file `spec`.

        `source` is the name of the source file. The block has to fit it, which the types step
        checks.
        """
        tables = {table["name"]: table for table in spec["resources"] if "columns" in table}
        entity_types_of = block["entity_types"]
        data_types = REUSED | {
            url: property_type["data_type"]
            for url, property_type in block.get("property_types", {}).items()
        }
        links = [
            (url, link)
            for url, entity_type in entity_types_of.items()
            for link in entity_type.get("links", [])
        ]
        read = read_columns(block)
        # The other end of a link is found by the column that the reference names.
        for url, link in links:
            entity_type, target = entity_types_of[url], entity_types_of[link["to"]]
            if "table" in link:
                between = tables[link["table"]]
                read[entity_type["table"]].update(
                    referenced_columns(between, [link["left"]], entity_type["table"])
                )
                read[target["table"]].update(
                    referenced_columns(between, [link["right"]], target["table"])
                )
            else:
                columns = link.get("columns", [link.get("column")])
                read[target["table"]].update(
                    referenced_columns(tables[entity_type["table"]], columns, target["table"])
                )
        return cls(
            vendor=vendor,
            source=source,
            tables=sorted(read),
            staging=[staging_model(vendor, tables[name], read[name]) for name in sorted(read)],
            entities=sorted(
                (
                    entity_model(url, entity_type, data_types)
                    for url, entity_type in entity_types_of.items()
                ),
                key=lambda model: model.name,
            ),
            links=sorted(
                (link_model(url, link, entity_types_of, tables) for url, link in links),
                key=lambda model: model.name,
            ),
        )

    def files(self) -> dict[str, str]:
        """Return the text of every file of the project, by its path within the project."""
        note = f"Generated by the dbt step from vendor.yaml and {self.source}. Do not edit by hand."
        sources = SOURCES.format(
            name=self.vendor, tables="".join(f"      - name: {name}\n" for name in self.tables)
        )
        files = {
            "dbt_project.yml": PROJECT.format(name=self.vendor),
            "macros/generate_schema_name.sql": SCHEMA_NAME,
            "models/sources.yml": sources,
            "models/projection/projected_entities.sql": listed("entity", self.entities),
            "models/projection/projected_links.sql": listed("link", self.links),
            **{
                f"models/outputs/{output}.sql": f"{{{{ hash_projection.{output}() }}}}\n"
                for output in ("entities", "links", "mappings")
            },
            **{f"models/staging/{model.name}.sql": model.sql for model in self.staging},
        }
        for folder, models in (("entities", self.entities), ("links", self.links)):
            for model in models:
                files[f"models/{folder}/{model.name}.sql"] = model.sql
                files[f"models/{folder}/{model.name}.yml"] = rendered({
                    "models": [model.declaration()]
                })
        return {
            # A comment of the template that ends in `-#}` leaves nothing in the query dbt runs,
            # not even its line break.
            path: (f"{{# {note} -#}}\n" if path.endswith(".sql") else f"# {note}\n") + text
            for path, text in sorted(files.items())
        }


def rendered(content: dict) -> str:
    """Return `content` as the text of a YAML file."""
    return yaml.dump(
        content, Dumper=Indented, sort_keys=False, width=1000, default_flow_style=False
    )


def issues(block: dict, spec: dict) -> list[str]:
    """Return what keeps the `types` block from being written as a dbt project.

    The block fits the source file `spec` already. What is left is what dbt and the package
    cannot hold: a property type without a known data type, a property type of another block
    on a column that its data type does not fit, one column for two properties, a table of
    links that can hold one link twice, and two models of one name.
    """
    found = []
    tables = {table["name"]: table for table in spec["resources"] if "columns" in table}
    known = REUSED.keys() | block.get("property_types", {}).keys()
    names: list[str] = []
    for url, entity_type in block["entity_types"].items():
        title = entity_type["title"]
        columns_of = tables[entity_type["table"]]["columns"]
        found += [
            f"{title}: the data type of {property_type} is not known"
            for property_type in entity_type["properties"]
            if property_type not in known
        ]
        found += [
            f"{title}: `{column}` is {columns_of[column]['data_type']}, which does not fit the "
            f"data type of {property_type}"
            for property_type, column in entity_type["properties"].items()
            if property_type in REUSED
            and REUSED[property_type]
            not in entity_types.FITS.get(columns_of[column]["data_type"], set())
        ]
        # A row of the table is a link, so the two columns have to tell one row from another.
        found += [
            f"{title}: the key of `{link['table']}` is not `{link['left']}` and `{link['right']}`,"
            " so one link can be there twice"
            for link in entity_type.get("links", [])
            if "table" in link
            and sorted(tables[link["table"]]["primary_key"])
            != sorted([link["left"], link["right"]])
        ]
        columns = list(entity_type["properties"].values())
        found += [
            f"{title}: `{column}` holds more than one property"
            for column in sorted(set(columns))
            if columns.count(column) > 1
        ]
        names.append(name_of(url))
        names += [link_name(url, link) for link in entity_type.get("links", [])]
    found += [
        f"two models would be named `{name}`"
        for name in sorted(set(names))
        if names.count(name) > 1
    ]
    return found


def issues_of(vendor: Vendor, spec: dict) -> list[str]:
    """Return what is wrong with the vendor's `types` block.

    `spec` is the newest source file. The block has to fit it, and it has to be something a
    dbt project can hold. A vendor without the block has no issues.

    A block without issues is also written as the types step and the dbt step write it, to
    nowhere, so that an error of either step shows here.
    """
    if "types" not in vendor.settings:
        return []
    block = vendor.settings["types"]
    found = entity_types.block_issues(block, spec) or issues(block, spec)
    if not found:
        entity_types.types_of(block)
        Project.of(vendor.folder.name, vendor.source_path().name, block, spec).files()
    return found


def project_of(vendor: Vendor, spec: dict) -> Project:
    """Return the dbt project of the vendor's `types` block, or say what is wrong with it."""
    found = issues_of(vendor, spec)
    if found:
        sys.exit("\n".join(f"issue     {issue}" for issue in found))
    return Project.of(vendor.folder.name, vendor.source_path().name, vendor.settings["types"], spec)


def main(arguments: argparse.Namespace) -> None:
    """Write the dbt project of the vendor that `arguments` names into the folder it names."""
    vendor = Vendor.load(arguments.vendor)
    if "types" not in vendor.settings:
        sys.exit(f"{arguments.vendor}/vendor.yaml has no `types` block")
    target: Path = arguments.to
    # A model that the block no longer has would stay in the folder and be built.
    if target.exists() and any(target.iterdir()):
        sys.exit(f"{target} is not empty")
    files = project_of(vendor, yaml.safe_load(vendor.source_path().read_text())).files()
    for path, text in files.items():
        (target / path).parent.mkdir(parents=True, exist_ok=True)
        (target / path).write_text(text)
    print(f"{target}: {len(files)} files")
