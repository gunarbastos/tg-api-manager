import themes from "daisyui/theme/object";

export const defaultSkin = "tgam";
export interface SkinSelection {
  skin: string;
}
export function validSkin(skin: unknown): skin is string {
  return (
    typeof skin === "string" &&
    (skin === defaultSkin || Object.hasOwn(themes, skin))
  );
}
