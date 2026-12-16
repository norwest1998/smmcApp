-- Classes now store the ARYA class_id itself (e.g. 11 for SOL) instead of the class code.
ALTER TABLE classes ADD COLUMN "arya_class_id" TEXT;
UPDATE classes SET arya_class_id = (SELECT CAST(a.class_id AS TEXT) FROM arya_classes a WHERE a.class_code = classes.arya_class_code);
ALTER TABLE classes DROP COLUMN "arya_class_code";
UPDATE sheet_map SET header = 'ARYA_Class_ID', column_name = 'arya_class_id'
  WHERE domain = 'members' AND sheet = 'Classes' AND header = 'ARYA_Class_Code';
