import {
  COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
  customerGpsBoundingBox,
  findNearestCustomerPinWithinMeters,
} from "./collectorLoginNearCustomer.js";
import { hasGpsCoordinates } from "./geo.js";

const CUSTOMER_GPS_SELECT = "customer_code,customer_name,latitude,longitude";
const CUSTOMER_GPS_BOX_LIMIT = 500;

export async function findNearestCustomerPinNearLocation(
  admin,
  location,
  maxMeters = COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
) {
  if (!admin || !hasGpsCoordinates(location)) {
    return { nearCustomer: false, nearest: null };
  }

  const box = customerGpsBoundingBox(location.latitude, location.longitude, maxMeters);
  if (!box) return { nearCustomer: false, nearest: null };

  const { data, error } = await admin
    .from("customers")
    .select(CUSTOMER_GPS_SELECT)
    .not("latitude", "is", null)
    .not("longitude", "is", null)
    .gte("latitude", box.minLat)
    .lte("latitude", box.maxLat)
    .gte("longitude", box.minLng)
    .lte("longitude", box.maxLng)
    .limit(CUSTOMER_GPS_BOX_LIMIT);

  if (error) throw error;

  const nearest = findNearestCustomerPinWithinMeters(data || [], location, maxMeters);
  return {
    nearCustomer: Boolean(nearest),
    nearest,
  };
}
