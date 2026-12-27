/**
 * Curated local representative food photography mapping.
 * Images are representative editorial visuals mapped to structured cuisines and dish names,
 * not photographs supplied by individual listed restaurants.
 */

export const HERO_IMAGE = "/images/hero-spread.jpg";

export const CUISINE_IMAGES: Record<string, string> = {
  Biryani: "/images/cuisine-biryani.jpg",
  Chinese: "/images/cuisine-chinese.jpg",
  Desserts: "/images/cuisine-desserts.jpg",
  Healthy: "/images/cuisine-healthy.jpg",
  "North Indian": "/images/cuisine-north-indian.jpg",
  Seafood: "/images/cuisine-seafood.jpg",
  "South Indian": "/images/cuisine-south-indian.jpg",
  "Street Food": "/images/cuisine-street-food.jpg",
};

const KEYWORD_IMAGES: [RegExp, string][] = [
  [/biryani/i, "/images/cuisine-biryani.jpg"],
  [/brownie|gulab jamun|rasmalai|custard|chikki/i, "/images/cuisine-desserts.jpg"],
  [/noodle|manchurian|fried rice|kung pao|chilli paneer|schezwan/i, "/images/cuisine-chinese.jpg"],
  [/prawn|crab|fish|coastal/i, "/images/cuisine-seafood.jpg"],
  [/salad|quinoa|sprouts|khichdi|grilled chicken bowl/i, "/images/cuisine-healthy.jpg"],
  [/dosa|idli|vada|upma|lemon rice|chettinad/i, "/images/cuisine-south-indian.jpg"],
  [/vada pav|dabeli|pani puri|bhel|pav bhaji|kathi roll/i, "/images/cuisine-street-food.jpg"],
  [/paneer|dal|chole|paratha|rogan|butter chicken|jeera rice/i, "/images/cuisine-north-indian.jpg"],
];

export function cuisineImage(cuisine?: string): string {
  if (!cuisine) return HERO_IMAGE;
  return CUISINE_IMAGES[cuisine] ?? HERO_IMAGE;
}

export function dishImage(dishName: string, cuisine?: string): string {
  for (const [pattern, path] of KEYWORD_IMAGES) {
    if (pattern.test(dishName)) return path;
  }
  return cuisineImage(cuisine);
}

/** Graceful fallback label for images when an asset fails to load. */
export const REPRESENTATIVE_IMAGE_NOTE = "Representative dish photos";
