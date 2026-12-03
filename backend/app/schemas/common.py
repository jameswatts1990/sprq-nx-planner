from typing import Annotated, Generic, Literal, TypeVar

from pydantic import BaseModel, StringConstraints

T = TypeVar("T")

# A physical cell's chemistry type - see engine.constants.CELL_TYPES.
CellType = Literal["sprq_nx", "sprq"]

# Who made a change, as stored in the audit log and the *_by columns (all String(120)).
ACTOR_MAX_LEN = 120

# An optional `actor` in a request body: trimmed, and over ACTOR_MAX_LEN is a 422 rather than a
# database error. A stopgap while the operator name is free text - once sign-in exists the actor
# comes from the session and these body fields go.
Actor = Annotated[str, StringConstraints(strip_whitespace=True, max_length=ACTOR_MAX_LEN)] | None


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
