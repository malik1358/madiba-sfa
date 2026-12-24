/** Official trading company used on customer-facing statements and quotations. */
export const COMPANY_NAME = "Noor Shukran Trading Company";
export const COMPANY_NAME_AR = "شركة نور شكران للتجارة";

/** Letterhead lines matching the Tally company statement header (street → VAT). */
export const COMPANY_ADDRESS_LINES = [
  "ABU AMROU AL AWZAI",
  "Building No.,City : 3301,Jeddah",
  "District,Postal Code : AL NAKHIL DIST,23241",
  "Region,Country : Jeddah,Saudi Arabia",
  "VAT No. : 312618815600003",
];

export const COMPANY_ADDRESS_LINES_AR = [
  "أبو عمرو العوزعي",
  "رقم المبنى، المدينة : 3301,جدة",
  "الحي، الرمز البريدي : حي النخيل، 23241",
  "المنطقة، الدولة : جدة، المملكة العربية السعودية",
  "الرقم الضريبي : 312618815600003",
];

export const COMPANY_VAT_NUMBER = "312618815600003";

export function companyAddressLinesForLang(lang = "en") {
  const source = lang === "ar" ? COMPANY_ADDRESS_LINES_AR : COMPANY_ADDRESS_LINES;
  return source.map((line) => String(line || ""));
}
