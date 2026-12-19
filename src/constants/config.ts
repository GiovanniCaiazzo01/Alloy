
export const FONT_LINK_ID = "ds-font-loader";
export function createDefaultTypographyToken() {
  return {
    size: "1rem",
    lineHeight: "150%",
    letterSpacing: "0",
    weight: 400,
  };
}

export function createDefaultScale(): Record<number, string> {
  return {
    100: "#f8f8f8",
    200: "#e8e8e8",
    300: "#d8d8d8",
    400: "#b8b8b8",
    500: "#989898",
    600: "#787878",
    700: "#585858",
    800: "#383838",
    900: "#181818",
  };
}
