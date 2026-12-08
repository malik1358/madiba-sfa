/**
 * WhatsApp click-to-chat URLs only treat %0A as a line break. Android often
 * turns summary text into CRLF (%0D%0A); WhatsApp then drops the breaks and the
 * message becomes one line. A Google Maps GPS link can then swallow everything
 * after it (shown as Distance%20from%20customer… in the chat). Strip CR here,
 * keep the Maps GPS line at the absolute end of the share, and avoid & in Maps URLs.
 */
export function normalizeWhatsappSummaryText(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}
