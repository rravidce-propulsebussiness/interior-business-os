-- A committed on-site QC finding must retain its project-scoped photo, including
-- after an interrupted response or a failed cache refresh. Keep historical
-- findings unchanged: a missing legacy object is an explicit recovery issue,
-- never a reason to erase or rewrite the inspection history.
-- This single DO statement is atomic and can be rerun after evidence recovery.
DO $migration$
DECLARE
  orphaned_reviews bigint;
BEGIN
  CREATE INDEX IF NOT EXISTS stage_qc_reviews_photo_scope_idx
    ON private.construction_stage_qc_item_reviews
      (organization_id, project_id, photo_id);

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'private.construction_stage_qc_item_reviews'::regclass
       AND conname = 'stage_qc_reviews_project_photo_fk'
  ) THEN
    ALTER TABLE private.construction_stage_qc_item_reviews
      ADD CONSTRAINT stage_qc_reviews_project_photo_fk
      FOREIGN KEY (organization_id, project_id, photo_id)
      REFERENCES private.site_media (organization_id, project_id, id)
      NOT VALID;
  END IF;

  -- NOT VALID enforces all new references and prevents deletion of every
  -- existing referenced photo immediately. Audit old references separately so
  -- an old orphan cannot block that protection or silently disappear at deploy.
  SELECT count(*) INTO orphaned_reviews
    FROM private.construction_stage_qc_item_reviews review
   WHERE NOT EXISTS (
     SELECT 1 FROM private.site_media media
      WHERE media.organization_id = review.organization_id
        AND media.project_id = review.project_id
        AND media.id = review.photo_id
   );
  IF orphaned_reviews = 0 THEN
    ALTER TABLE private.construction_stage_qc_item_reviews
      VALIDATE CONSTRAINT stage_qc_reviews_project_photo_fk;
  ELSE
    RAISE WARNING 'QC evidence integrity: % historical review(s) have no project-scoped photo; all history is retained and new references are enforced. Restore the original evidence before validating stage_qc_reviews_project_photo_fk.', orphaned_reviews;
  END IF;
END;
$migration$;
