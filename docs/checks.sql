-- First two queries should return no rows. Use a consistent read when checking live traffic.
START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY;

SELECT a.id, a.balance, COALESCE(t.net,0) AS computed_balance
FROM accounts a LEFT JOIN (
    SELECT account_id, SUM(IF(account_id=1,debit_amount-credit_amount,credit_amount-debit_amount)) AS net
    FROM ledger_entries GROUP BY account_id
) t ON t.account_id=a.id
WHERE a.balance <> COALESCE(t.net,0);

SELECT a.id, a.reserved, COALESCE(t.held,0) AS computed_hold
FROM accounts a LEFT JOIN (
    SELECT payer, SUM(amount) AS held FROM payments WHERE state='PENDING' GROUP BY payer
) t ON t.payer=a.id
WHERE a.reserved <> COALESCE(t.held,0);

SELECT status, COUNT(*) AS events, MIN(created_at) AS oldest
FROM outbox WHERE status <> 'DONE' GROUP BY status;

COMMIT;
