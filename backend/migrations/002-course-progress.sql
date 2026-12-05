CREATE TABLE course_resource_completions (
  course_id BIGINT NOT NULL,
  student_id BIGINT NOT NULL,
  resource_id BIGINT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, student_id, resource_id),
  FOREIGN KEY (course_id, student_id) REFERENCES course_enrollments(course_id, student_id) ON DELETE CASCADE
);

CREATE INDEX course_resource_completions_resource_idx ON course_resource_completions (resource_id);
