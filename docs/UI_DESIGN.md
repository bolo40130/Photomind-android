# PhotoMind UI Design System

## Direction
A polished, photo-first Android gallery experience inspired by the clarity and image-led layouts of leading gallery products. Do not copy proprietary layouts or assets. The product should feel calm, premium, trustworthy, and purpose-built for photo cleanup.

## Visual language
- Chinese-first labels and plain-language explanations.
- Material 3-compatible interaction patterns.
- Cool neutral canvas, white surfaces, restrained indigo brand accent, soft mint privacy/success states.
- Rounded surfaces (12–30 dp), consistent 4/8 dp spacing rhythm, thin separators instead of heavy borders.
- Typography hierarchy: bold page title, compact section headings, muted supporting labels.
- Icons from one consistent outline icon family.
- Light and dark themes planned; initial prototype establishes light theme tokens.

## Main navigation
1. 首页 — privacy promise, scan entry point, library overview, smart-cleanup categories.
2. 重复照片 — exact duplicate groups, hash-confirmed status, group selection and review.
3. 相似照片 — similarity/burst groups, confidence explanation, side-by-side comparison.
4. 设置 — permissions, scan scope, theme, local data and privacy information.

## Interaction standards
- Every scan state must distinguish idle, requesting permission, scanning, paused, complete, cancelled, and error.
- Empty states should explain what happens next, not just show an icon.
- Selection must be visible and countable; destructive actions require a second confirmation.
- Similarity suggestions must never be styled as confirmed duplicates.
- No automatic deletion and no misleading reclaimable-space estimate before analysis.

## Screen quality checklist
- Consistent safe areas and bottom navigation.
- Scrollable content on small Android screens.
- Touch targets approximately 44–48 dp or larger.
- Loading, empty, permission-denied, partial-access and error states.
- No clipped labels, overlapping controls or fake functional buttons.
- Test on narrow and large screens, light and dark system modes.

## Prototype note
The first home/category/settings screens use placeholder values and explanatory empty states. Real MediaStore data, scanning progress and deletion controls are not yet wired.
