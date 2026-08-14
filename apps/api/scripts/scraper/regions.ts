// Where surplus physically is, and where cooks physically are.
//
// `region` used to be a bare string on both `surplus` and `user.prefs`, which
// made "same region" the only possible relationship — a Jakarta cook could
// never see Bandung's glut two hours away, and could just as easily have been
// offered Medan's, 1,400 km off. Neither is right, and you cannot tell them
// apart without coordinates.
//
// Coordinates are city centroids (WGS84). Good enough for "can this survive
// the trip?", which is a question about hours, not metres.
import { toIngredientId } from "./slug";

export type Region = {
  /** Indonesian name; drives the ID (Jakarta -> JAKARTA). */
  name: string;
  /** Administrative label for the UI. */
  label: string;
  lat: number;
  lng: number;
  /**
   * Island. Not used by the distance model yet, and that is a known gap: two
   * points 400 km apart are a morning's drive on Java and a ferry booking
   * between Java and Sumatra. Recorded now so the model can grow a sea leg
   * without a migration.
   */
  island: string;
};

export const REGIONS: Region[] = [
  { name: "Jakarta", label: "DKI Jakarta", lat: -6.2088, lng: 106.8456, island: "Jawa" },
  {
    name: "Bandung",
    label: "Kota Bandung, Jawa Barat",
    lat: -6.9175,
    lng: 107.6191,
    island: "Jawa",
  },
  {
    name: "Semarang",
    label: "Kota Semarang, Jawa Tengah",
    lat: -6.9667,
    lng: 110.4167,
    island: "Jawa",
  },
  {
    name: "Surabaya",
    label: "Kota Surabaya, Jawa Timur",
    lat: -7.2575,
    lng: 112.7521,
    island: "Jawa",
  },
  {
    name: "Medan",
    label: "Kota Medan, Sumatera Utara",
    lat: 3.5952,
    lng: 98.6722,
    island: "Sumatera",
  },
  {
    name: "Makassar",
    label: "Kota Makassar, Sulawesi Selatan",
    lat: -5.1477,
    lng: 119.4327,
    island: "Sulawesi",
  },
];

export const REGION_IDS = REGIONS.map((region) => toIngredientId(region.name));
