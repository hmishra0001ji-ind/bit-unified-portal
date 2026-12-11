-- PL/SQL (Oracle-style) concepts for BIT Unified ERP
-- Note: SQLite runs schema.sql. This file demonstrates PL/SQL constructs requested by the project.

-- 1) Sequence + trigger for invoice numbers (Oracle style)
CREATE SEQUENCE fee_invoice_seq START WITH 1001 INCREMENT BY 1;

CREATE OR REPLACE TRIGGER trg_fee_invoice_no
BEFORE INSERT ON fee_invoices
FOR EACH ROW
WHEN (NEW.invoice_no IS NULL)
BEGIN
  :NEW.invoice_no := 'INV-' || TO_CHAR(fee_invoice_seq.NEXTVAL);
END;
/

-- 2) Procedure: record payment and update invoice status atomically
CREATE OR REPLACE PROCEDURE record_payment (
  p_invoice_id   IN NUMBER,
  p_amount       IN NUMBER,
  p_method       IN VARCHAR2,
  p_txn_ref      IN VARCHAR2,
  p_received_by  IN NUMBER,
  p_status       OUT VARCHAR2
) AS
  v_due   NUMBER;
  v_paid  NUMBER;
BEGIN
  IF p_amount <= 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'Payment amount must be positive');
  END IF;

  SELECT amount_due, amount_paid INTO v_due, v_paid
  FROM fee_invoices WHERE id = p_invoice_id FOR UPDATE;

  INSERT INTO payments(invoice_id, amount, method, txn_ref, received_by, paid_at)
  VALUES (p_invoice_id, p_amount, p_method, p_txn_ref, p_received_by, SYSTIMESTAMP);

  v_paid := v_paid + p_amount;
  IF v_paid >= v_due THEN
    p_status := 'paid';
  ELSIF v_paid > 0 THEN
    p_status := 'partial';
  ELSE
    p_status := 'due';
  END IF;

  UPDATE fee_invoices
  SET amount_paid = v_paid, status = p_status
  WHERE id = p_invoice_id;

  INSERT INTO audit_logs(user_id, action, entity, entity_id, details, created_at)
  VALUES (p_received_by, 'PAYMENT', 'fee_invoice', TO_CHAR(p_invoice_id),
          'amount=' || p_amount || ';status=' || p_status, SYSTIMESTAMP);

  COMMIT;
EXCEPTION
  WHEN NO_DATA_FOUND THEN
    ROLLBACK;
    RAISE_APPLICATION_ERROR(-20002, 'Invoice not found');
  WHEN DUP_VAL_ON_INDEX THEN
    ROLLBACK;
    RAISE_APPLICATION_ERROR(-20003, 'Duplicate transaction reference');
  WHEN OTHERS THEN
    ROLLBACK;
    RAISE;
END record_payment;
/

-- 3) Function: attendance percentage for a student in an offering
CREATE OR REPLACE FUNCTION attendance_pct (
  p_enrollment_id IN NUMBER
) RETURN NUMBER IS
  v_total   NUMBER := 0;
  v_present NUMBER := 0;
BEGIN
  SELECT COUNT(*),
         SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END)
  INTO v_total, v_present
  FROM attendance
  WHERE enrollment_id = p_enrollment_id;

  IF v_total = 0 THEN
    RETURN 0;
  END IF;
  RETURN ROUND((v_present / v_total) * 100, 2);
END attendance_pct;
/

-- 4) Cursor example: list defaulters for a term
CREATE OR REPLACE PROCEDURE list_fee_defaulters (p_term IN VARCHAR2) AS
  CURSOR c_defaulters IS
    SELECT s.roll_no, u.full_name, i.amount_due, i.amount_paid,
           (i.amount_due - i.amount_paid) AS balance
    FROM fee_invoices i
    JOIN students s ON s.id = i.student_id
    JOIN users u ON u.id = s.user_id
    WHERE i.term = p_term AND i.status <> 'paid'
    ORDER BY balance DESC;
BEGIN
  FOR r IN c_defaulters LOOP
    DBMS_OUTPUT.PUT_LINE(r.roll_no || ' | ' || r.full_name || ' | due=' || r.balance);
  END LOOP;
END list_fee_defaulters;
/

-- 5) Trigger: audit grievance status changes
CREATE OR REPLACE TRIGGER trg_grievance_audit
AFTER UPDATE OF status ON grievances
FOR EACH ROW
BEGIN
  INSERT INTO audit_logs(user_id, action, entity, entity_id, details, created_at)
  VALUES (:NEW.user_id, 'STATUS_CHANGE', 'grievance', TO_CHAR(:NEW.id),
          'from=' || :OLD.status || ';to=' || :NEW.status, SYSTIMESTAMP);
END;
/
