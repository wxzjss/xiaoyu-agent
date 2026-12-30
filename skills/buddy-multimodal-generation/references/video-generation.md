# Video Generation

The decision layer for video (tool `VideoGen`): shot and motion description, duration and aspect ratio, subject consistency, and continuing across turns. When to ask, reference material, failure handling, and delivery rules are in SKILL.md "ImageGen / VideoGen Rules" and are not repeated here.

Route first: if the effect the user wants matches a template in SKILL.md "Image-to-Video Effects" (such as hugging, kissing, making a heart, transformation, Live Photo, portrait motion, pet effects, holiday effects) → go back to SKILL.md and use `video-fx`, not this document. Criterion: use `video-fx` only when the user wants a single fixed effect with no custom camera movement, duration, aspect ratio, or storyboard; if any of these is described, or the request is text-to-video or first-frame / image-to-video, use `VideoGen` and follow this document.

## When the User Wants Something Beyond What the Tool Can Do

`VideoGen` and its parameters are the full extent of the capabilities this document covers. **Do not use a billed call to probe whether something is possible**, and do not keep retrying a rejected value with different numbers — when an error comes back, fix it as the error says.

Never downgrade silently. First determine whether the part that cannot be done is a core requirement of this request:

- **It is a core requirement** → stop before generating, explain that this cannot be done right now, and offer alternative paths the user can take. Do not deliver something "close but not what the user asked for" instead.
- **It only lowers quality** → explain the limitation and use `AskUserQuestion` to have the user explicitly choose whether to accept it; do not start until the user has chosen.

**Never do any of these**:
- Show or push forward a flow that is bound to fail
- Cram a multi-storyboard request into one video and claim it is done
- Hand over a storyboard script as the video deliverable (a script is text, not video)
- Quietly downgrade to delivering images

## Scene References

| reference | When to load |
|---|---|
| `references/video/short-video.md` | Vertical short videos, product-selling videos, social media short videos |

---

## 1. Prompt Details

General prompt rules are in SKILL.md. Fill in a vague request along these dimensions: subject, action / motion, scene, camera movement, lighting, mood.

## 2. Shot Language (the Core Content of the Prompt)

The biggest difference between a video prompt and an image prompt is that **it must describe motion**. A static scene description yields a video that barely moves.

State all four clearly:

1. What the subject is doing — a concrete action or change of state; not "a person standing" but "a person turns and walks toward the window"
2. How the camera moves — push in (emphasis), pull out (reveal the environment), pan (sweep across a row), tracking (follow the action), orbit (rotate around the subject to show it). **Use sparingly, one movement per shot**; stacking several gets messy
3. Lighting and mood — key light direction, hardness, color temperature; mood words (serene / tense / warm / stark)
4. End state — what the frame settles on when the shot ends. Without it, the ending tends to drift

**Pacing**: do not cram too many events into a single-shot video. One shot tells one thing, and the action has a beginning and an end.

## 3. Duration and Aspect Ratio

- Duration: when unspecified, use a shorter default.
- Aspect ratio: infer from the use — short video, mobile → portrait; landscape playback, presentation → landscape. With a first frame, the aspect ratio follows the first frame; when the aspect ratio the user explicitly stated differs from the first frame, follow the user's aspect ratio and mention it in the reply.

When a spec the user wants has no corresponding parameter, or is rejected, do not describe it in the prompt to pretend it is satisfied, and do not report it afterward as implemented.

## 4. Consistency

For subject / scene / style consistency in video, **the most reliable way to anchor is a visual reference**; text descriptions cannot hold identity details.

- With a reference image, anchor with it — bring the reference image into the request as the first frame (optionally with a last frame); the video starts from this image, and the subject and style are anchored by it. When multiple videos must be consistent, establish and reuse a style anchor per Section 6 of `references/image/series-consistency.md`.
- With none at all — consistency can only come from **precise, reused text descriptions**: freeze the subject description into one block of text and reuse it word for word when multiple videos are needed. This approach is **clearly weaker than reference-image anchoring**, and there will be visible drift between videos; **tell the user honestly**, and do not promise cross-video consistency.
- Strict cross-video identity consistency is not achievable. A reference image can only approximate it; there will still be visible differences between videos. When the user has a hard requirement for this (the same person appears in multiple videos and must be the same person), explain this limitation and let the user decide; **do not force it and then deliver a pile of videos that do not match**.

## 5. Missing Results and Continuing Across Turns

Video is slow; timeouts and mid-way interruptions are more common than with images. Not getting a result back does not mean nothing was generated — follow the video failure handling in SKILL.md "Failures and Retries"; do not retry it as an ordinary failure.

- **Across turns**: when the user comes back next turn asking "is the video ready?", answer from the result actually obtained in the previous turn; if no finished video was obtained, say so honestly; do not claim it is done from memory.
- To lower the chance of a timeout you can shorten the duration or lower the resolution, but that is **a new generation, not a retry**: get the user's consent first.
- Never send another request just because you are "not sure whether the last one succeeded"
