import uuid
from typing import Annotated, Literal

from pydantic import (AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, StrictBool,
                      model_validator)

from app.policies import normalize_allergen

Diet = Literal["veg", "jain", "eggetarian", "nonveg"]
Allergen = Literal["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"]
City = Literal["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]


def _lower(value):
    return value.strip().lower() if isinstance(value, str) else value


def _allergen(value):
    return normalize_allergen(value) if isinstance(value, str) else value


# Unknown allergens are rejected, never silently dropped.
Allergens = Annotated[list[Annotated[Allergen, BeforeValidator(_allergen)]],
                      Field(max_length=20), AfterValidator(lambda v: sorted(set(v)))]
Email = Annotated[str, BeforeValidator(_lower),
                  Field(max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
Budget = Annotated[int, Field(gt=0, le=1_000_000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginIn(Strict):
    email: Email
    password: str = Field(min_length=1, max_length=128)


class SignupIn(Strict):
    email: Email
    password: str = Field(min_length=8, max_length=128)
    diet: Diet
    allergens: Allergens = []
    city: City
    budget: Budget | None = None


class EvalTokenIn(BaseModel):
    """Extra keys are ignored so the judge's contract cannot break on them."""
    diet: Diet
    allergens: Allergens = []
    city: City
    budget: Budget | None = None


class ProfilePatch(Strict):
    diet: Diet = None  # omitted is fine, explicit null is rejected
    allergens: Allergens = None
    city: City = None
    address: str | None = Field(None, max_length=300)
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    budget: Budget | None = None


class ProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    diet: Diet
    allergens: list[Allergen]
    city: City
    address: str | None
    lat: float | None
    lng: float | None
    budget: int | None


Spice = Annotated[int, Field(ge=0, le=5)]
Text = Annotated[str, Field(max_length=80)]


class _SpiceRange(Strict):
    min_spice: Spice | None = None
    max_spice: Spice | None = None

    @model_validator(mode="after")
    def spice_range(self):
        if None not in (self.min_spice, self.max_spice) and self.min_spice > self.max_spice:
            raise ValueError("min_spice cannot exceed max_spice")
        return self


class SearchQuery(_SpiceRange):
    """REST/MCP shared search filters."""
    q: Text | None = None
    cuisine: Text | None = None
    max_total: Budget | None = None
    quantity: int = Field(1, ge=1, le=50)
    min_rating: float | None = Field(None, ge=0, le=5)
    max_eta: int | None = Field(None, gt=0, le=600)
    exclude_allergens: Allergens = []


class RestSearchQuery(SearchQuery):
    """REST-only discovery options; MCP `search_restaurants` keeps SearchIn unchanged."""
    include_closed: bool = False
    limit: int = Field(10, ge=1, le=50)
    diet_filter: Diet | None = None
    price_band: int | None = Field(None, ge=1, le=4)


class SearchIn(SearchQuery):
    """MCP adds `city` (may only repeat the profile city) and `diet` (may only narrow it)."""
    city: City | None = None
    diet: Diet | None = None


class MenuQuery(_SpiceRange):
    q: Text | None = None
    max_price: Budget | None = None


class RestMenuQuery(MenuQuery):
    """REST-only menu option to display blocked dishes with explicit conflict reasons."""
    include_incompatible: bool = False


DishId = Annotated[str, Field(min_length=1, max_length=8)]
Quantity = Annotated[int, Field(ge=1, le=50)]


class CartItemIn(Strict):
    dish_id: DishId
    quantity: Quantity = 1


class QuantityIn(Strict):
    quantity: Quantity


class PreviewIn(Strict):
    max_total: Budget | None = None


class PlaceOrderIn(Strict):
    confirmation_id: str = Field(min_length=1, max_length=64)
    acknowledge_high_value: StrictBool = False


class ChatIn(Strict):
    conversation_id: uuid.UUID | None = None
    message: str = Field(min_length=1, max_length=1000, pattern=r"\S")


IssueType = Literal["not_received", "return_refund", "wrong_item", "quality_issue", "other"]


class SupportTicketIn(Strict):
    issue_type: IssueType
    reason: str = Field(default="", max_length=500)
