import type { Page } from '@playwright/test';

/** Hold only viewport-driven study activation. Explicit selection/focus still
 * mounts the requested owner; unrelated observers keep their native behavior. */
export async function holdDeferredStudyObservers(page: Page) {
  await page.addInitScript(() => {
    const Original = window.IntersectionObserver;
    window.IntersectionObserver = class extends Original {
      observe(target: Element) {
        if (!target.hasAttribute('data-progressive-study-placeholder')) super.observe(target);
      }
    };
  });
}
