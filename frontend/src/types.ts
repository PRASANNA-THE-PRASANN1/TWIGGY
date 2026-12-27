export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export const DIETS: [Diet, string, string][] = [
  ["veg", "Vegetarian", "Plant-based & dairy dishes (no egg, meat, or seafood)"],
  ["jain", "Jain", "Vegetarian dishes marked Jain-friendly in the menu"],
  ["eggetarian", "Eggetarian", "Vegetarian plus egg-containing dishes"],
  ["nonveg", "Non-vegetarian", "All menu items subject to your allergen limits"],
];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export const ALLERGEN_LABELS: Record<string, string> = {
  dairy: "Dairy",
  egg: "Egg",
  gluten: "Gluten",
  peanut: "Peanut",
  shellfish: "Shellfish",
  soy: "Soy",
  tree_nut: "Tree nut",
};

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export const CUISINES = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;

export interface Profile {
  diet: Diet;
  allergens: string[];
  city: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  budget: number | null;
}

export interface DishConflict {
  code: string;
  message: string;
}

export interface Dish {
  id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  rating: number;
  eta_minutes: number;
  orderable?: boolean;
  blocked_reasons?: DishConflict[];
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  matching_dishes: number;
  dishes: Dish[];
  open?: boolean;
  open_hours?: string;
  min_price?: number | null;
}

export interface SearchResponse {
  restaurants: Restaurant[];
  total: number;
  applied: {
    city: string;
    diet: Diet;
    exclude_allergens: string[];
    max_total: number | null;
    quantity: number;
  };
  allergen_note: string;
}

export interface MenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    price_band: number;
    distance_km: number;
    open: boolean;
    open_hours?: string;
  };
  dishes: Dish[];
  hidden_by_diet_or_allergy: number;
  allergen_note: string;
}

export interface Line {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type?: "veg" | "egg" | "nonveg";
  allergens?: string[];
}

export interface Cart {
  restaurant: { id: string; name: string } | null;
  items: Line[];
  total: number;
  budget: number | null;
  version?: number;
  issues: { dish_id: string | null; code: string; message: string }[];
}

export interface Summary {
  restaurant?: { id?: string; name: string };
  items: Line[];
  total: number;
  eta_minutes?: number;
  requires_high_value_acknowledgement: boolean;
  allergen_note?: string;
}

export interface Preview extends Summary {
  confirmation_id: string;
  expires_at?: string;
}

export interface Order {
  order_id: string;
  status: string;
  restaurant: { id: string; name: string };
  items: Line[];
  total: number;
  eta_minutes: number;
  placed_at: string;
  cancelled_at?: string | null;
  cancellable: boolean;
  timeline: { status: string; at: string; reached: boolean }[];
  simulated?: boolean;
}

export interface FrequentDish {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  rating: number;
  eta_minutes: number;
  times_ordered: number;
  total_quantity: number;
  last_ordered_at: string;
  within_budget: boolean;
}

export interface Personalization {
  order_count: number;
  usual_restaurant: {
    id: string;
    name: string;
    cuisine: string;
    rating: number;
    order_count: number;
    open: boolean;
  } | null;
  frequent_dishes: FrequentDish[];
  preferred_cuisines: { cuisine: string; count: number }[];
  typical_order_total: number | null;
  excluded_from_history: number;
  allergen_note: string;
}

export type IssueType =
  | "not_received"
  | "return_refund"
  | "wrong_item"
  | "quality_issue"
  | "other";

export const ISSUE_LABELS: [IssueType, string][] = [
  ["not_received", "Order not received"],
  ["return_refund", "Return / refund"],
  ["wrong_item", "Wrong item delivered"],
  ["quality_issue", "Food quality issue"],
  ["other", "Other issue"],
];

export interface DeliveryPartner {
  name: string;
  phone: string;
  simulated: boolean;
}

export interface Contact {
  restaurant: { id: string; name: string; city: string };
  phone: string;
  email: string;
  open_hours: string;
  twiggy_support_phone: string;
  twiggy_support_email: string;
  order_id?: string;
  order_status?: string;
  delivery_partner?: DeliveryPartner;
  simulated: boolean;
  disclaimer: string;
}

export interface SupportTicket {
  ticket_id: string;
  order_id: string;
  issue_type: IssueType;
  reason: string;
  status: string;
  refund_eligible: boolean;
  refund_amount: number;
  resolution_eta_minutes: number;
  note: string;
  created_at: string;
  delivery_partner?: DeliveryPartner;
  simulated: boolean;
  disclaimer: string;
}
