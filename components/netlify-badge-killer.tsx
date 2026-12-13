"use client";

import { useEffect } from "react";

/**
 * Netlify's free-plan badge is injected outside the React tree, sometimes after
 * hydration. CSS hides the known shapes immediately; this observer also removes
 * late variants and walks open shadow roots (plain querySelectorAll cannot see
 * inside them). Closed shadow roots cannot be reached from page JavaScript.
 */
const NETLIFY_SELECTOR = [
    'iframe[src*="netlify"]',
    "iframe#nl-badge-frame",
    "iframe#nl-hud-frame",
    'iframe[title="Powered by Netlify"]',
    'div[id*="netlify"]',
    'div[class*="netlify"]',
    "#netlify-drawer-container",
    "netlify-drawer",
    'script[src*="/.netlify/scripts/hud"]',
].join(",");

function removeNetlifyNodes(root: Document | ShadowRoot): void {
    root.querySelectorAll(NETLIFY_SELECTOR).forEach(node => node.remove());
    root.querySelectorAll("*").forEach(node => {
        if (node.shadowRoot) removeNetlifyNodes(node.shadowRoot);
    });
}

export function NetlifyBadgeKiller() {
    useEffect(() => {
        let scheduled = false;
        const sweep = () => {
            if (scheduled) return;
            scheduled = true;
            window.requestAnimationFrame(() => {
                scheduled = false;
                removeNetlifyNodes(document);
            });
        };

        sweep();
        const observer = new MutationObserver(sweep);
        observer.observe(document.documentElement, { childList: true, subtree: true });
        // Some badge variants mount after the first paint; keep a short low-cost
        // safety net, then rely on the mutation observer.
        const interval = window.setInterval(sweep, 1000);
        const stopInterval = window.setTimeout(() => window.clearInterval(interval), 15_000);

        return () => {
            observer.disconnect();
            window.clearInterval(interval);
            window.clearTimeout(stopInterval);
        };
    }, []);

    return null;
}
