process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-key-12345678901234567890";
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://koperasi:koperasi_pass@localhost:5432/koperasi_test";
process.env.NUSANET_SSO_CLIENT_ID = process.env.NUSANET_SSO_CLIENT_ID || "test-client-id";
process.env.NUSANET_SSO_CLIENT_SECRET = process.env.NUSANET_SSO_CLIENT_SECRET || "test-client-secret";

if (!(globalThis as any).NativeRequest) {
    (globalThis as any).NativeRequest = Request;
}
if (!(globalThis as any).NativeHeaders) {
    (globalThis as any).NativeHeaders = Headers;
}

import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register();
}

const originalGetComputedStyle = window.getComputedStyle;
window.getComputedStyle = (elt) => {
    return {
        ...originalGetComputedStyle(elt),
        border: '',
        getPropertyValue: () => ''
    } as any;
};

class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
}
window.ResizeObserver = ResizeObserver;
window.matchMedia = window.matchMedia || function() {
    return { matches: false, addListener: function() {}, removeListener: function() {} };
};
