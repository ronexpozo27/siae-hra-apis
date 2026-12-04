ALTER TABLE siae_hra_apis.mock_profiles
  ADD COLUMN modality text NOT NULL DEFAULT '',
  ADD CONSTRAINT mock_profiles_modality_check CHECK (
    modality = '' OR (service = 'img' AND modality IN ('tac', 'eco', 'rx', 'rm'))
  );

UPDATE siae_hra_apis.mock_profiles
SET modality = CASE payload #>> '{image,dataset}'
  WHEN 'organamnist' THEN 'tac'
  WHEN 'breastmnist' THEN 'eco'
  WHEN 'pneumoniamnist' THEN 'rx'
  WHEN 'figshare-brain-mri' THEN 'rm'
  ELSE CASE WHEN jsonb_array_length(payload -> 'reports') = 1 THEN
    CASE payload #>> '{reports,0,study}'
      WHEN 'Tomografía simulada' THEN 'tac'
      WHEN 'Ecografía simulada' THEN 'eco'
      WHEN 'Radiografía simulada' THEN 'rx'
      WHEN 'Resonancia magnética simulada' THEN 'rm'
      ELSE ''
    END
  ELSE '' END
END
WHERE service = 'img' AND available;

ALTER TABLE siae_hra_apis.mock_profiles DROP CONSTRAINT mock_profiles_pkey;
ALTER TABLE siae_hra_apis.mock_profiles ADD PRIMARY KEY (service, subject_key, modality);
