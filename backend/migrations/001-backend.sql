ALTER TABLE users
  ADD COLUMN active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN profile_image TEXT;

CREATE UNIQUE INDEX users_email_lower_unique ON users (lower(email));
CREATE INDEX courses_teacher_id_idx ON courses (teacher_id);
CREATE INDEX course_enrollments_student_id_idx ON course_enrollments (student_id, course_id);

CREATE TABLE sessions (
  id UUID PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE drive_accounts (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL,
  google_email TEXT NOT NULL,
  refresh_token_encrypted TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE drive_oauth_states (
  token_hash TEXT PRIMARY KEY,
  session_id UUID NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE resources
  ALTER COLUMN file_url DROP NOT NULL,
  ADD COLUMN original_filename TEXT,
  ADD COLUMN mime_type TEXT,
  ADD COLUMN drive_file_id TEXT,
  ADD COLUMN drive_permission_id TEXT,
  ADD CONSTRAINT resources_drive_private CHECK (
    (drive_file_id IS NULL AND drive_permission_id IS NULL)
    OR (drive_file_id IS NOT NULL AND drive_permission_id IS NOT NULL AND visibility = 'private')
  );

CREATE TABLE resource_files (
  resource_id BIGINT PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
  data BYTEA NOT NULL
);
CREATE INDEX resources_owner_idx ON resources (uploaded_by, id DESC);

ALTER TABLE notices
  ADD COLUMN course_id BIGINT REFERENCES courses(id) ON DELETE CASCADE,
  ADD COLUMN audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'students', 'teachers', 'course')),
  ADD CONSTRAINT notices_course_audience CHECK ((audience = 'course') = (course_id IS NOT NULL));
CREATE INDEX notices_course_idx ON notices (course_id, id DESC);

CREATE TABLE notifications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notice_id BIGINT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ,
  UNIQUE (user_id, notice_id)
);
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);

CREATE TABLE email_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notice_id BIGINT REFERENCES notices(id) ON DELETE CASCADE,
  reset_token_hash TEXT REFERENCES password_resets(token_hash) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX email_outbox_pending_idx ON email_outbox (next_attempt_at, id) WHERE sent_at IS NULL;

ALTER TABLE meetings
  DROP CONSTRAINT meetings_course_id_fkey,
  ADD CONSTRAINT meetings_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
  ADD COLUMN ends_at TIMESTAMPTZ CHECK (ends_at > scheduled_at),
  ADD COLUMN type TEXT NOT NULL DEFAULT 'general_meeting' CHECK (type IN ('online_class', 'general_meeting')),
  ADD COLUMN status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled'));

CREATE TABLE meeting_participants (
  meeting_id BIGINT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE ai_interactions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id BIGINT REFERENCES courses(id) ON DELETE SET NULL,
  resource_id BIGINT REFERENCES resources(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('chat', 'summarize', 'quiz')),
  input TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_interactions_user_idx ON ai_interactions (user_id, id DESC);

CREATE TABLE resource_reports (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  resource_id BIGINT REFERENCES resources(id) ON DELETE SET NULL,
  reported_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
  reviewed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX resource_reports_pending_idx ON resource_reports (resource_id, reported_by) WHERE status = 'pending';

CREATE TABLE audit_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
