import type { InterfaceLocale } from "$/locale/interface_language";
import { calendarText } from "$/locale/calendar";

// The rail and the properties panel share one ordered menu, one set of
// bilingual labels and one initial format mapping. These formats are stored
// on the new calendar field; the menu itself never evaluates a clock value.
export const dateTimeMenuKeys = ["date", "time", "datetime"] as const;
export type DateTimeMenuKind = typeof dateTimeMenuKeys[number];

export const dateTimeInitialFormats: Record<DateTimeMenuKind, string> = {
  date: "YYYY-MM-DD",
  time: "HH:mm:ss",
  datetime: "YYYY-MM-DD HH:mm:ss",
};

export const numericDateFormats: Record<DateTimeMenuKind, string> = {
  date: "YYYYMMDD",
  time: "HHmmss",
  datetime: "YYYYMMDDHHmmss",
};

export function dateTimeMenuLabels(locale: InterfaceLocale) {
  const labels = calendarText[locale];
  return {
    title: labels.menu,
    items: dateTimeMenuKeys.map(key => ({ key, label: labels.menuItems[key] })),
  };
}
