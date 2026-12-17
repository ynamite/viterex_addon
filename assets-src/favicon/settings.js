export function toFaviconSettings(values, siteName) {
	const transformation = (group) => ({
		type: values[`favicon_${group}_type`],
		backgroundColor: values[`favicon_${group}_bg`] || "#ffffff",
		backgroundRadius: values[`favicon_${group}_radius`] / 100,
		imageScale: values[`favicon_${group}_scale`] / 100,
		brightness: values[`favicon_${group}_brightness`] / 100,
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
