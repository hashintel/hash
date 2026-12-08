"""What a tenant brings to a source file."""

from collections.abc import Mapping
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Connection:
    """A tenant's part of a collection.

    `secret` is the tenant's key or token, which is sent as the source file's `auth` setting
    says. `values` fill the placeholders of the source file's paths, such as the owner and the
    name of a repository. `since` is where the first collection starts; without it, everything
    is collected.
    """

    secret: str | None = None
    values: Mapping[str, str] = field(default_factory=dict)
    since: str | None = None
