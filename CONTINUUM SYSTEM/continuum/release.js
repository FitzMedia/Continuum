"use strict";

// Single source of truth for the Continuum product release. Runtime, launcher,
// interface labels, and kernel records all read this value. Engine and file
// format versions (Image Forge pipelines, Blueprint packages, the Sentra bridge
// protocol) are versioned independently in their own modules and must not be
// tied to this number.
const PRODUCT_VERSION = "4.0.0";
const PRODUCT_RELEASE_NAME = "Professional Toolset";

module.exports = { PRODUCT_VERSION, PRODUCT_RELEASE_NAME };
