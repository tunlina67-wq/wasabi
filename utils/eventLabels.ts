// utils/eventLabels.ts
// Plain words for every timeline event (used by the practice result; the teacher report can use it too).
export const EVENT_LABEL: Record<string, string> = {
  joined_ready: 'Joined the waiting room', identity_photo: 'Identity photo taken', practice_wait_skipped: 'Skipped the waiting time (practice)',
  late_requested: 'Asked to enter late', late_allowed: 'Teacher allowed late entry',
  entered: 'Entered the exam with the code', reconnected: 'Reconnected', reconnect_needed: 'Opened in another browser',
  resumed_other_browser: 'Continued in another browser', reconnect_code_given: 'Teacher gave a reconnect code',
  wrong_code: 'Typed a wrong code', code_tries_reset: 'Teacher unlocked code tries', phone_blocked: 'Tried to enter on a phone',
  banned: 'Banned by teacher', unbanned: 'Unbanned by teacher', consent_given: 'Agreed to camera/microphone monitoring',
  tab_hidden: 'Left the exam tab', focus_lost: 'Window lost focus', returned: 'Came back', print_screen: 'Pressed PrintScreen',
  fullscreen_exit: 'Left fullscreen', copy: 'Copied text', cut: 'Cut text', paste: 'Pasted text',
  copy_blocked: 'Tried to copy (blocked)', cut_blocked: 'Tried to cut (blocked)', paste_blocked: 'Tried to paste (blocked)',
  right_click_blocked: 'Right-clicked (blocked)', warnings_limit: 'Reached the warning limit',
  camera_off: 'Camera off', camera_on: 'Camera back on', camera_denied: 'Camera access blocked', mic_off: 'Microphone off',
  no_face: 'No face visible', face_back: 'Face visible again', multiple_faces: 'More than one person visible',
  phone_seen: 'Phone visible', camera_covered: 'Camera covered or dark', camera_uncovered: 'Camera uncovered',
  detector_unavailable: 'Camera checks could not start', voice_detected: 'Talking detected', voice_stopped: 'Talking stopped',
  screen_share_started: 'Started screen sharing', screen_share_stopped: 'Stopped screen sharing',
  screen_share_wrong: 'Shared a window instead of the screen', multiple_screens: 'Has more than one screen',
  camera_snapshot: 'Camera snapshot', screen_snapshot: 'Screen snapshot', trap_word_found: 'AI trap word found in an answer',
  submitted: 'Submitted', left_page: 'Screen when leaving the exam', auto_submitted: 'Submitted automatically (time up)', reviewed: 'Teacher saved a decision',
  exam_paused: 'Exam paused (left fullscreen)', pause_reason_given: 'Wrote the reason', pause_approved: 'Allowed to continue',
  pause_denied: 'Not allowed to continue (exam ended)',
};