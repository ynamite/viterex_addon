import assert from "node:assert/strict";
import { test } from "node:test";
import { iconColorApplies, toFaviconSettings } from "../../assets-src/favicon/settings.js";

const base = { favicon_dark_icon: "none" };
for (const g of ["desktop", "dark", "touch", "manifest"]) {
	Object.assign(base, { [`favicon_${g}_type`]: "none", [`favicon_${g}_bg`]: "#ffffff", [`favicon_${g}_radius`]: "70", [`favicon_${g}_scale`]: "70", [`favicon_${g}_brightness`]: "100" });
}

test("percentages become fractions for every platform", () => {
	const s = toFaviconSettings({ ...base, favicon_touch_type: "background", favicon_touch_bg: "#123abc", favicon_touch_radius: "25", favicon_touch_scale: "0", favicon_touch_brightness: "200" }, "Site");
	assert.deepEqual(s.icon.touch.transformation, { type: "background", backgroundColor: "#123abc", backgroundRadius: 0.25, imageScale: 0, brightness: 2 });
	assert.deepEqual(s.icon.desktop.regularIconTransformation, { type: "none", backgroundColor: "#ffffff", backgroundRadius: 0.7, imageScale: 0.7, brightness: 1 });
	assert.equal(s.path, "/");
});

test("missing and non-numeric percentages use defaults on every platform", () => {
	for (const value of [undefined, null, "", " ", "invalid", "12px", "Infinity", Number.NaN]) {
		const values = { ...base };
		for (const group of ["desktop", "dark", "touch", "manifest"]) {
			for (const field of ["radius", "scale", "brightness"]) values[`favicon_${group}_${field}`] = value;
		}
		const { desktop, touch, webAppManifest } = toFaviconSettings(values, "Site").icon;
		for (const transformation of [desktop.regularIconTransformation, desktop.darkIconTransformation, touch.transformation, webAppManifest.transformation]) {
			assert.equal(transformation.backgroundRadius, 0);
			assert.equal(transformation.imageScale, 1);
			assert.equal(transformation.brightness, 1);
		}
	}
});

test("zero percentages stay zero", () => {
	const { transformation } = toFaviconSettings({ ...base, favicon_touch_radius: "0", favicon_touch_scale: 0, favicon_touch_brightness: "0" }, "Site").icon.touch;
	assert.equal(transformation.backgroundRadius, 0);
	assert.equal(transformation.imageScale, 0);
	assert.equal(transformation.brightness, 0);
});

test("names fall back: app title → short name → site name", () => {
	let s = toFaviconSettings(base, "Site");
	assert.equal(s.icon.webAppManifest.name, "Site");
	assert.equal(s.icon.webAppManifest.shortName, "Site");
	assert.equal(s.icon.touch.appTitle, "Site");
	s = toFaviconSettings({ ...base, favicon_name: "Long", favicon_short_name: "S", favicon_app_title: "" }, "Site");
	assert.equal(s.icon.webAppManifest.name, "Long");
	assert.equal(s.icon.touch.appTitle, "S");
});

test("manifest background is independent of theme color", () => {
	const s = toFaviconSettings({ ...base, favicon_theme_color: "#c8102e", favicon_manifest_bg_color: "#000000" }, "Site");
	assert.equal(s.icon.webAppManifest.themeColor, "#c8102e");
	assert.equal(s.icon.webAppManifest.backgroundColor, "#000000");
});

test("empty background color falls back to white; dark icon type passes through", () => {
	const s = toFaviconSettings({ ...base, favicon_dark_bg: "", favicon_dark_icon: "specific" }, "Site");
	assert.equal(s.icon.desktop.darkIconTransformation.backgroundColor, "#ffffff");
	assert.equal(s.icon.desktop.darkIconType, "specific");
});

test("icon color applies to SVG sources only", () => {
	assert.equal(iconColorApplies("svg", "#c8102e"), true);
	assert.equal(iconColorApplies("png", "#c8102e"), false);
	assert.equal(iconColorApplies("svg", ""), false);
	assert.equal(iconColorApplies("svg", "red"), false);
});
