// utils/detectionRules.ts   — NEW file
// The rules around the camera models, as plain logic (no browser calls) so they can be tested.
// useFaceWatch gives them what the models saw; they decide what counts.

export type Box = { x: number; y: number; w: number; h: number };
export type FaceDet = { box: Box; score: number };

export const EXTRA_FACE_SCORE = 0.6;     // a 2nd/3rd face counts only if the model is this sure (the camera lenses on the back of a phone look like eyes)
export const NO_FACE_SECONDS = 30;       // face (and person) gone this long → "no face" (serious; a few seconds of lost tracking is normal)
export const PERSON_SCORE = 0.4;         // the object model must be this sure it sees a person
export const PERSON_RECENT_MS = 6000;    // a person seen in the last 6 s still counts as "someone is there"
export const PHONE_HITS_NEEDED = 2;      // phone must be seen twice …
export const PHONE_HIT_WINDOW_MS = 8000; // … within 8 s (not necessarily in a row: the model finds phones only now and then)
export const PHONE_REARM_MS = 10000;     // reported again only after 10 s without a phone

// MediaPipe boundingBox {originX, originY, width, height} (pixels) → Box
export function toBox(d: any): Box | null {
  const b = d?.boundingBox;
  return b ? { x: b.originX, y: b.originY, w: b.width, h: b.height } : null;
}

// is the centre of this box inside one of the phone boxes (grown by 15 %)?
function onPhone(face: Box, phones: Box[]): boolean {
  const cx = face.x + face.w / 2, cy = face.y + face.h / 2;
  return phones.some((p) => cx >= p.x - p.w * 0.15 && cx <= p.x + p.w * 1.15 && cy >= p.y - p.h * 0.15 && cy <= p.y + p.h * 1.15);
}

// present = faces in the picture that are not on a phone; real = those the model is sure about
export function countFaces(faces: FaceDet[], phones: Box[]): { present: number; real: number; label: number; keep: number[] } {
  const keep = faces.map((_, i) => i).filter((i) => !onPhone(faces[i].box, phones));
  const real = keep.filter((i) => faces[i].score >= EXTRA_FACE_SCORE).length;
  return { present: keep.length, real, label: keep.length === 0 ? 0 : Math.max(1, real), keep };
}

export class NoFaceWatch {
  private since = 0;
  private reported = false;
  // faces = faces in the picture, personNear = the object model sees a person (so a lost face is only lost tracking)
  tick(now: number, faces: number, personNear: boolean): { event: 'no_face' | 'face_back' | null; seconds: number } {
    if (faces > 0 || personNear) {
      const was = this.reported, secs = this.since ? Math.round((now - this.since) / 1000) : 0;
      this.since = 0; this.reported = false;
      return { event: was ? 'face_back' : null, seconds: secs };
    }
    if (!this.since) this.since = now;
    if (!this.reported && now - this.since >= NO_FACE_SECONDS * 1000) {
      this.reported = true;
      return { event: 'no_face', seconds: Math.round((now - this.since) / 1000) };
    }
    return { event: null, seconds: 0 };
  }
}

export class PhoneWatch {
  private hits: number[] = [];
  private lastHit = 0;
  private reported = false;
  // seen = the object model found a phone in this picture; returns true when to report it NOW
  tick(now: number, seen: boolean): boolean {
    if (seen) { this.hits.push(now); this.lastHit = now; }
    this.hits = this.hits.filter((t) => now - t <= PHONE_HIT_WINDOW_MS);
    if (this.reported) {
      if (this.lastHit && now - this.lastHit > PHONE_REARM_MS) { this.reported = false; this.hits = []; }
      return false;
    }
    if (this.hits.length >= PHONE_HITS_NEEDED) { this.reported = true; return true; }
    return false;
  }
}
