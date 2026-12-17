export function toFaviconSettings(values, siteName) {
	const percentage = (value, fallback) => {
		const number = value == null || String(value).trim() === "" ? Number.NaN : Number(value);
		return (Number.isFinite(number) ? number : fallback) / 100;
	};
	const transformation = (group) => ({
		type: values[`favicon_${group}_type`],
		backgroundColor: values[`favicon_${group}_bg`] || "#ffffff",
		backgroundRadius: percentage(values[`favicon_${group}_radius`], 0),
		imageScale: percentage(values[`favicon_${group}_scale`], 100),
		brightness: percentage(values[`favicon_${group}_brightness`], 100),
	});
	return {
		icon: {
			desktop: {
				regularIconTransformation: transformation("desktop"),
				darkIconType: values.favicon_dark_icon,
				darkIconTransformation: transformation("dark"),
			},
			touch: {
				transformation: transformation("touch"),
				appTitle: values.favicon_app_title || values.favicon_short_name || siteName,
			},
			webAppManifest: {
				transformation: transformation("manifest"),
				name: values.favicon_name || siteName,
				shortName: values.favicon_short_name || siteName,
				backgroundColor: values.favicon_manifest_bg_color || "#ffffff",
				themeColor: values.favicon_theme_color || "#ffffff",
			},
		},
		path: "/",
	};
}

export function iconColorApplies(sourceType, color) {
	return sourceType === "svg" && /^#[0-9a-fA-F]{6}$/.test(color);
}
