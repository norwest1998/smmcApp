-- members/Members
CREATE TABLE members (
  "id" TEXT PRIMARY KEY,
  "active" TEXT,
  "member_name" TEXT,
  "membership" TEXT,
  "start_date" TEXT,
  "end_date" TEXT,
  "paid_up" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "whatsapp" TEXT,
  "duplicate" TEXT,
  "address_line" TEXT,
  "suburb" TEXT,
  "postcode" TEXT,
  "emergency_contact_name" TEXT,
  "emergency_contact_number" TEXT,
  "calendar_subscription" TEXT,
  "home_club" TEXT,
  "committee" TEXT
);
CREATE INDEX members_email ON members (email);

-- members/Classes
CREATE TABLE classes (
  "class_id" TEXT PRIMARY KEY,
  "class_name" TEXT,
  "coordinator" TEXT,
  "restrictions" TEXT,
  "handicap" TEXT,
  "insignia" TEXT
);

-- members/ClassMembers
CREATE TABLE class_members (
  "boat_id" TEXT PRIMARY KEY,
  "active" TEXT,
  "member" TEXT,
  "class" TEXT,
  "sail_no" TEXT,
  "model" TEXT,
  "handicap" TEXT,
  "hrn" TEXT,
  "gh" TEXT,
  "gh_hcap" TEXT,
  "hull_colour" TEXT,
  "class_id" TEXT
);
CREATE INDEX class_members_member ON class_members (member);

-- members/Committee
CREATE TABLE committee (
  _id INTEGER PRIMARY KEY,
  "role" TEXT,
  "member" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "notify_member_application" TEXT,
  "approve_member_application" TEXT,
  "start_of_term" TEXT,
  "end_of_term" TEXT,
  "constitutional_office_bearers" TEXT,
  "committee_id" TEXT
);

-- members/CommitteeRoles
CREATE TABLE committee_roles (
  "id" TEXT PRIMARY KEY,
  "role" TEXT,
  "description" TEXT,
  "office_bearer" TEXT,
  "active" TEXT
);

-- members/Regattas
CREATE TABLE regattas (
  "id" TEXT PRIMARY KEY,
  "championship_name" TEXT,
  "class" TEXT,
  "regatta_type" TEXT,
  "week_of_month" TEXT,
  "time" TEXT,
  "hcap_formula" TEXT,
  "hcap_lt_4" TEXT,
  "hcap_lt_7" TEXT,
  "hcap_lt_13" TEXT,
  "hcap_13_plus" TEXT,
  "format_id" TEXT,
  "entry_required" TEXT,
  "coordinator" TEXT
);

-- members/Tracking
CREATE TABLE member_tracking (
  _id INTEGER PRIMARY KEY,
  "code" TEXT,
  "timestamp" TEXT,
  "member_name" TEXT,
  "member_email" TEXT,
  "email_status" TEXT,
  "response_date" TEXT,
  "reminder_date" TEXT
);

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('members', 'Members', 'ID', 'members', 'id', 1, 1),
  ('members', 'Members', 'Active', 'members', 'active', 2, 0),
  ('members', 'Members', 'MemberName', 'members', 'member_name', 3, 0),
  ('members', 'Members', 'Membership', 'members', 'membership', 4, 0),
  ('members', 'Members', 'Start Date', 'members', 'start_date', 5, 0),
  ('members', 'Members', 'End Date', 'members', 'end_date', 6, 0),
  ('members', 'Members', 'Paid up', 'members', 'paid_up', 7, 0),
  ('members', 'Members', 'Phone', 'members', 'phone', 8, 0),
  ('members', 'Members', 'email', 'members', 'email', 9, 0),
  ('members', 'Members', 'WhatsApp', 'members', 'whatsapp', 10, 0),
  ('members', 'Members', 'Duplicate', 'members', 'duplicate', 11, 0),
  ('members', 'Members', 'Address Line', 'members', 'address_line', 12, 0),
  ('members', 'Members', 'Suburb', 'members', 'suburb', 13, 0),
  ('members', 'Members', 'PCode', 'members', 'postcode', 14, 0),
  ('members', 'Members', 'Emergency Contact Name', 'members', 'emergency_contact_name', 15, 0),
  ('members', 'Members', 'Emergency Contact Number', 'members', 'emergency_contact_number', 16, 0),
  ('members', 'Members', 'Calendar Subscription', 'members', 'calendar_subscription', 17, 0),
  ('members', 'Members', 'Home Club', 'members', 'home_club', 18, 0),
  ('members', 'Members', 'Committee', 'members', 'committee', 19, 0),
  ('members', 'Classes', 'ClassID', 'classes', 'class_id', 1, 1),
  ('members', 'Classes', 'ClassName', 'classes', 'class_name', 2, 0),
  ('members', 'Classes', 'Coordinator', 'classes', 'coordinator', 3, 0),
  ('members', 'Classes', 'Restrictions', 'classes', 'restrictions', 4, 0),
  ('members', 'Classes', 'Handicap', 'classes', 'handicap', 5, 0),
  ('members', 'Classes', 'Insignia', 'classes', 'insignia', 6, 0),
  ('members', 'ClassMembers', 'BoatID', 'class_members', 'boat_id', 1, 1),
  ('members', 'ClassMembers', 'Active', 'class_members', 'active', 2, 0),
  ('members', 'ClassMembers', 'Member', 'class_members', 'member', 3, 0),
  ('members', 'ClassMembers', 'Class', 'class_members', 'class', 4, 0),
  ('members', 'ClassMembers', 'SailNo', 'class_members', 'sail_no', 5, 0),
  ('members', 'ClassMembers', 'Model', 'class_members', 'model', 6, 0),
  ('members', 'ClassMembers', 'Handicap', 'class_members', 'handicap', 7, 0),
  ('members', 'ClassMembers', 'HRN', 'class_members', 'hrn', 8, 0),
  ('members', 'ClassMembers', 'GH', 'class_members', 'gh', 9, 0),
  ('members', 'ClassMembers', 'GH HCap', 'class_members', 'gh_hcap', 10, 0),
  ('members', 'ClassMembers', 'Hull Colour', 'class_members', 'hull_colour', 11, 0),
  ('members', 'ClassMembers', 'ClassId', 'class_members', 'class_id', 12, 0),
  ('members', 'Committee', 'Role', 'committee', 'role', 1, 0),
  ('members', 'Committee', 'Member', 'committee', 'member', 2, 0),
  ('members', 'Committee', 'Email', 'committee', 'email', 3, 0),
  ('members', 'Committee', 'Phone #', 'committee', 'phone', 4, 0),
  ('members', 'Committee', 'Notify Member Application', 'committee', 'notify_member_application', 5, 0),
  ('members', 'Committee', 'Approve Member Application', 'committee', 'approve_member_application', 6, 0),
  ('members', 'Committee', 'Start of Term', 'committee', 'start_of_term', 7, 0),
  ('members', 'Committee', 'End of Term', 'committee', 'end_of_term', 8, 0),
  ('members', 'Committee', 'Constitutional Office Bearers', 'committee', 'constitutional_office_bearers', 9, 0),
  ('members', 'Committee', 'ID', 'committee', 'committee_id', 10, 0),
  ('members', 'CommitteeRoles', 'ID', 'committee_roles', 'id', 1, 1),
  ('members', 'CommitteeRoles', 'Role', 'committee_roles', 'role', 2, 0),
  ('members', 'CommitteeRoles', 'Description', 'committee_roles', 'description', 3, 0),
  ('members', 'CommitteeRoles', 'Office Bearer', 'committee_roles', 'office_bearer', 4, 0),
  ('members', 'CommitteeRoles', 'Active', 'committee_roles', 'active', 5, 0),
  ('members', 'Regattas', 'ID', 'regattas', 'id', 1, 1),
  ('members', 'Regattas', 'ChampionshipName', 'regattas', 'championship_name', 2, 0),
  ('members', 'Regattas', 'Class', 'regattas', 'class', 3, 0),
  ('members', 'Regattas', 'RegattaType', 'regattas', 'regatta_type', 4, 0),
  ('members', 'Regattas', 'WeekofMonth', 'regattas', 'week_of_month', 5, 0),
  ('members', 'Regattas', 'Time', 'regattas', 'time', 6, 0),
  ('members', 'Regattas', 'Hcap Formula', 'regattas', 'hcap_formula', 7, 0),
  ('members', 'Regattas', '<4', 'regattas', 'hcap_lt_4', 8, 0),
  ('members', 'Regattas', '<7', 'regattas', 'hcap_lt_7', 9, 0),
  ('members', 'Regattas', '<13', 'regattas', 'hcap_lt_13', 10, 0),
  ('members', 'Regattas', '13+', 'regattas', 'hcap_13_plus', 11, 0),
  ('members', 'Regattas', 'formatId', 'regattas', 'format_id', 12, 0),
  ('members', 'Regattas', 'entryRequired', 'regattas', 'entry_required', 13, 0),
  ('members', 'Regattas', 'Coordinator', 'regattas', 'coordinator', 14, 0),
  ('members', 'Tracking', 'Code', 'member_tracking', 'code', 1, 0),
  ('members', 'Tracking', 'Timestamp', 'member_tracking', 'timestamp', 2, 0),
  ('members', 'Tracking', 'Member Name', 'member_tracking', 'member_name', 3, 0),
  ('members', 'Tracking', 'Member email', 'member_tracking', 'member_email', 4, 0),
  ('members', 'Tracking', 'Email status', 'member_tracking', 'email_status', 5, 0),
  ('members', 'Tracking', 'Response Date', 'member_tracking', 'response_date', 6, 0),
  ('members', 'Tracking', 'Reminder Date', 'member_tracking', 'reminder_date', 7, 0);
