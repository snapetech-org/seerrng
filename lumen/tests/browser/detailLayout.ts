import type { Page } from '@playwright/test';

// Movie and series pages fold Details and Cast & Crew into boxes below 1040px. Wider windows
// show them open in the side column or Details card, so there is nothing to click open.
export const foldedDetails = (page: Page) =>
  (page.viewportSize()?.width ?? 0) < 1040;
