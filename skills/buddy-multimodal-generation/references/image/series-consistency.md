# Series Consistency and the Anchor Chain

What to do when multiple artifacts must read as "a set". **Multiple scenes share this document** (full brand identity package, mascot, IP merchandise, e-commerce detail images, image series); scene references do not repeat these rules.

## 1. When It Counts as "a Set"

In the following cases, the multiple artifacts are **not independent** and must be handled per this document:

- The same **subject identity** recurs (IP character, mascot, product, person)
- A series with a unified **style / theme** (a series of social media images, matching materials, matching module images)
- Multiple materials under the same **design system** (full brand identity package)

⚠️ **Misjudging is very costly**: treating a set as independent images and sending several pure text-to-image requests in parallel lets each one drift, ending with a pile of images in mismatched styles, all of which must be redone.

## 2. The Anchor Chain (Core Method)

**Produce one anchor first, then derive everything else from it as a reference image.**

1. **Make the anchor** — generate the first image with pure text-to-image and have the user confirm it, **or** use the reference image the user provided directly.
2. **Do not fan out before the anchor is confirmed.** The anchor is the baseline for the whole set; mass-producing before the baseline is settled means mass rework.
3. **Generate every other image from a reference image**, bringing the anchor into the request as the reference image and explicitly requiring that the anchor's identity / style be kept.
4. For character / product derivations, or when the user reports drift, **bring the anchor together with the other already confirmed artifacts** as multiple references to lock it down tighter.

Because later steps use the anchor artifact, this is a **dependent serial chain** — you must wait until the anchor is actually complete and its artifact reference is obtained before starting the rest; no jumping ahead with concurrent requests.

## 3. What the Anchor Is for Each Scene

| Scene | Anchor |
|---|---|
| Full brand identity package | The confirmed Logo (if the user already has a Logo, use it directly) |
| Logo design | The final version (all showcase images derive from it) |
| Brand mascot | The confirmed main image (front-facing, neutral and friendly, full body) |
| IP merchandise extension | The confirmed turnaround, or the character image the user provided |
| E-commerce detail images | The user's real product photo (the single source of truth). All base images derive from the real photo; no per-image confirmation needed |

⚠️ When the anchor has not yet been made and confirmed, **stop and lock it first**; do not make derivations first.

## 4. What Consistency Depends On

**Reference images, not text.** Text descriptions cannot carry identity details (except for extremely well-known public figures).

Do three things at once:

1. **Bring the anchor into the request as a reference image** — never substitute text such as "the one from last time" or "the previous style".
2. **Lock the description and reuse it verbatim** — freeze the subject description and style tokens into one block of text and **reuse it as-is** in every derivation prompt, changing only the action / scene / crop.
3. **State what to keep and what to change** — every derivation prompt must spell out the invariants. Just saying "keep it consistent" has no binding force; be specific: keep the same proportions, signature features (list each one), color scheme, and style; change only the requested viewpoint.

### Invariants That Must Be Listed Item by Item

Choose by the nature of the scene:

- **Character / mascot** — proportions, signature features (ear shape, patterns, accessories, and so on), colors, style, baseline expression
- **Product / clothing** — shape, proportions, material, color, marks, the real text on the product
- **Mark / Logo** — shape, proportions, color, structure, stroke weight, white space
- **Style series** — medium texture, color scheme, lighting, composition logic, detail density

## 5. How to Organize Artifacts

Per SKILL.md "Artifact References": each artifact gets a semantic role name (hero, side view, detail-fabric…), one role gets one generation request, and several images returned at once count only as candidates for that same role. Refer to artifacts by role name from then on.

## 6. Continuing Across Turns

Users rarely finish in one go. "Give me a few more in the same style", "change the scene but keep this feel", "same as last time" are all continuation signals; if you cannot tell whether it is a continuation or a fresh start, ask.

### 6.1 An Anchor Has Two Parts, Both Required

1. **Anchor artifact** — the image / video the user accepted itself, the source of visual truth
2. **Anchor description** — the style description text used when it was generated (medium texture, color scheme, lighting, composition logic, subject features)

Recording only the artifact, it cannot be reused for pure text-to-image; recording only the description, text cannot carry the visual details.

### 6.2 When to Set an Anchor

- The user accepts or picks an output, or says "this one" → immediately record it as an anchor together with the description used at the time, bound to a role name
- When the scene requires locking a baseline first (the table in Section 3), that image is the anchor
- When a reference image the user provided is used as the baseline, it is also an anchor

### 6.3 How to Use It in Later Turns

1. **Confirm the anchor still exists** — if the reference is invalid, explain the situation and ask the user to provide it again; ⚠️ **do not restate the style of that time from memory**
2. **Use the anchor artifact as the reference image and reuse the anchor description verbatim**, changing only what this turn needs to change
3. **State what stays and what changes** — hard-code the invariants into the prompt to avoid "everything changed a little"

### 6.4 Changing Style vs. Adjusting

- "Make the colors a bit brighter", "move the person a bit more to the left" → adjustment; keep the anchor
- "Switch to a hand-drawn style", "make the whole thing feel cooler" → style change; retire the old anchor and set a new one; do not keep using the old anchor while accommodating the new direction

If you cannot tell, ask. Historical anchors are references, not orders: when what the user says this turn conflicts with history, follow this turn.

## 7. Hard Requirements When Deriving

These must be met when sending the request:

- **Bring the anchor as a reference image into every derivation request**, not regenerate it from text
- **Exactly one anchor**; do not switch baselines midway
- **Every derivation prompt lists the invariants** (Section 4)
- **What should differ actually differs** — at planning time, make each image correspond to a different scene, pose, or crop; each cell of a scene grid is a different environment, and a detail close-up is a tight crop of a different detail, not another wide shot. Revise any plan where two images differ only in text

When a scene reference has more specific requirements, the scene wins.
