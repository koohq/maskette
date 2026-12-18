import "@testing-library/jest-dom/vitest";

// jsdom 31.1 added pointer capture, but only its simulated mouse (pointer id 1) counts as an active
// pointer, so capturing the pointer of a synthetic touch or pen event throws NotFoundError. Browsers
// only deliver pointer events for active pointers, so capture is a no-op in the tests.
Element.prototype.setPointerCapture = () => undefined;
Element.prototype.releasePointerCapture = () => undefined;
