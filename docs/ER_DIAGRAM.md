# Combined ER Diagram (inferred)

Sources (observed): bitmesra.ac.in, archive.bitmesra.ac.in, erpportal.bitmesra.ac.in, admission pages, exam/academic sections, tp.bitmesra.co.in.  
**[ASSUMED]** Internal ERP tables are inferred from visible modules/workflows (no credentialed access).

```mermaid
erDiagram
  ROLES ||--o{ USERS : assigns
  USERS ||--o| STUDENTS : "is student"
  USERS ||--o| FACULTY : "is faculty"
  DEPARTMENTS ||--o{ PROGRAMS : offers
  DEPARTMENTS ||--o{ COURSES : owns
  DEPARTMENTS ||--o{ FACULTY : employs
  PROGRAMS ||--o{ STUDENTS : enrolls
  COURSES ||--o{ COURSE_OFFERINGS : scheduled_as
  FACULTY ||--o{ COURSE_OFFERINGS : teaches
  STUDENTS ||--o{ ENROLLMENTS : takes
  COURSE_OFFERINGS ||--o{ ENROLLMENTS : contains
  ENROLLMENTS ||--o{ ATTENDANCE : has
  ENROLLMENTS ||--o{ ASSESSMENTS : has
  STUDENTS ||--o{ FEE_INVOICES : billed
  FEE_INVOICES ||--o{ PAYMENTS : receives
  HOSTELS ||--o{ HOSTEL_ALLOCATIONS : allocates
  STUDENTS ||--o{ HOSTEL_ALLOCATIONS : gets
  BOOKS ||--o{ LIBRARY_LOANS : borrowed_in
  STUDENTS ||--o{ LIBRARY_LOANS : borrows
  USERS ||--o{ NOTICES : posts
  USERS ||--o{ GRIEVANCES : raises
  GRIEVANCES ||--o{ GRIEVANCE_ACTIONS : has
  COMPANIES ||--o{ PLACEMENT_DRIVES : runs
  PLACEMENT_DRIVES ||--o{ PLACEMENT_APPLICATIONS : receives
  STUDENTS ||--o{ PLACEMENT_APPLICATIONS : submits
  USERS ||--o{ AUDIT_LOGS : generates

  USERS { int id PK; string email UK; string password_hash; string full_name; int role_id FK; string status }
  STUDENTS { int id PK; int user_id FK; string roll_no UK; int program_id FK; int batch_year; int semester }
  COURSES { int id PK; string code UK; string title; int credits; int department_id FK }
  COURSE_OFFERINGS { int id PK; int course_id FK; int faculty_id FK; string term; int day_of_week; int start_hour; int end_hour }
  ENROLLMENTS { int id PK; int student_id FK; int offering_id FK; string status }
  ATTENDANCE { int id PK; int enrollment_id FK; date att_date; string status }
  ASSESSMENTS { int id PK; int enrollment_id FK; string component; float marks_obtained; float max_marks; string grade }
  FEE_INVOICES { int id PK; int student_id FK; string term; float amount_due; float amount_paid; string status }
  PAYMENTS { int id PK; int invoice_id FK; float amount; string method; string txn_ref UK }
  GRIEVANCES { int id PK; int user_id FK; string subject; string status; int priority }
  PLACEMENT_DRIVES { int id PK; int company_id FK; string title; string status }
```

## Module coverage mapping
| BIT source (observed) | Unified module |
|---|---|
| bitmesra.ac.in (home/about/departments/notices) | Public CMS pages + notice board |
| Admission pages / FAQ | Admissions module/page |
| erpportal.bitmesra.ac.in (student/employee login) | Auth + role dashboards |
| ERP student services (profile/reg/exam/fees) | Student profile/enrollment/attendance/results/fees |
| Examination section | Assessments/results + exam notices |
| tp.bitmesra.co.in placement portal | Placement drives/applications |
| Hostel/library/grievance references | Hostel allocation, library loans, grievance tickets |
| Admin/accounts | Admin console, payments, audit log |