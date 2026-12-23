"""What a tenant selects of a source file, and what that selection collects.

A source file states how every table is filled. From that follows a tree: a table sits at the
top when it has its own list, below the table it is read per row of, or below the table whose
rows it arrives inside. A selection ticks nodes of that tree. A tick means that the rows are
stored. Whatever sits above a ticked node is fetched, because it has to be, and is stored only
when it is ticked too. A reference never changes what is fetched.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path

import yaml


class InvalidSelectionError(ValueError):
    """A selection names something that its source file does not offer."""


class How(StrEnum):
    """How the rows of a node are got."""

    LIST = "list"
    """From the table's own list."""
    PER = "per"
    """From a list that is read once per row of the node above."""
    INSIDE = "inside"
    """Cut out of the rows of the node above, without a request."""


@dataclass(frozen=True)
class Node:
    """One way to get rows of one table.

    `path` names the node by the tables from the top down to it: `issues/users` is the users
    found inside issues. A table that several tables carry has one node below each of them.
    `stored` is false for a list that is read for other tables and is no table itself.
    """

    path: str
    table: str
    how: How
    stored: bool

    @property
    def above(self) -> list[str]:
        """The tables above this node, from the top down."""
        return self.path.split("/")[:-1]


@dataclass(frozen=True)
class Plan:
    """What a selection collects: the tables to store, each with where its rows come from.

    A piece is a table and the list its rows come from. The rows of `users` that are found
    inside issues are the piece `("users", "issues")`. A table's own rows come from its own list.
    """

    pieces: frozenset[tuple[str, str]]
    lists: frozenset[str]
    """The lists that have to be read."""

    def stores(self, table: str, source: str) -> bool:
        return (table, source) in self.pieces

    @property
    def tables(self) -> set[str]:
        return {table for table, _ in self.pieces}


@dataclass(frozen=True)
class Selection:
    """A tenant's selection, as a selection file holds it.

    Without `select`, everything of the source file is collected.
    """

    source: str
    version: int
    select: tuple[str, ...] | None

    @classmethod
    def load(cls, path: Path) -> Selection:
        """Read a selection file. YAML and JSON are both read."""
        held = yaml.safe_load(path.read_text(encoding="utf-8"))
        select = held.get("select")
        return cls(
            source=held["source"],
            version=int(held["version"]),
            select=None if select is None else tuple(select),
        )


def nodes(spec: dict) -> list[Node]:
    """Return the tree of a source file, each node after the node it sits below.

    Raises `InvalidSelectionError` when the file names a table to fill from that it does not
    hold, or when its tables are each other's parents.
    """
    tables = {table["name"]: table for table in spec["resources"]}
    per: dict[str, list[str]] = {}
    inside: dict[str, list[str]] = {}
    for name, table in tables.items():
        carriers = [place["table"] for place in table.get("x-embedded", [])]
        if "x-link" in table:
            carriers.append(table["x-link"]["table"])
        for carrier in dict.fromkeys(carriers):
            inside.setdefault(carrier, []).append(name)
        if "x-parent-table" in table:
            per.setdefault(table["x-parent-table"], []).append(name)
    unknown = sorted((per.keys() | inside.keys()) - tables.keys())
    if unknown:
        raise InvalidSelectionError(f"the source file fills tables from {unknown}, which it lacks")

    found: list[Node] = []

    def descend(name: str, path: str, how: How) -> None:
        if name in path.split("/")[:-1]:
            raise InvalidSelectionError(f"{name} is read per row of itself, by way of {path}")
        found.append(Node(path=path, table=name, how=how, stored="columns" in tables[name]))
        found.extend(
            Node(path=f"{path}/{child}", table=child, how=How.INSIDE, stored=True)
            for child in inside.get(name, [])
        )
        for child in per.get(name, []):
            descend(child, f"{path}/{child}", How.PER)

    below = {name for names in (*per.values(), *inside.values()) for name in names}
    for name in tables:
        if name not in below:
            descend(name, name, How.LIST)
    reached = {node.table for node in found}
    if reached != tables.keys():
        raise InvalidSelectionError(
            f"{sorted(tables.keys() - reached)} are only read per row of each other"
        )
    return found


def plan(spec: dict, select: Sequence[str] | None) -> Plan:
    """Return what `select` collects of the source file `spec`.

    `select` holds the paths of the ticked nodes. None ticks every node. Raises
    `InvalidSelectionError` for a path that is no node, and for a node that cannot be stored.
    """
    tree = {node.path: node for node in nodes(spec)}
    ticked = [node.path for node in tree.values() if node.stored] if select is None else select
    pieces: set[tuple[str, str]] = set()
    lists: set[str] = set()
    for path in ticked:
        node = tree.get(path)
        if node is None:
            raise InvalidSelectionError(f"`{path}` is not in {spec['name']} v{spec['x-version']}")
        if not node.stored:
            raise InvalidSelectionError(
                f"`{path}` is a list that is read for other tables and holds no rows to store"
            )
        if node.how is How.INSIDE:
            pieces.add((node.table, node.above[-1]))
            lists.update(node.above)
        else:
            pieces.add((node.table, node.table))
            lists.update([*node.above, node.table])
    tables = {table["name"]: table for table in spec["resources"]}
    for name in {table for table, _ in pieces}:
        # The list that says which rows of a stored table are gone is read as well.
        gone = tables[name].get("x-deletes")
        lists.update(
            step for node in tree.values() if node.table == gone for step in node.path.split("/")
        )
    return Plan(pieces=frozenset(pieces), lists=frozenset(lists))
