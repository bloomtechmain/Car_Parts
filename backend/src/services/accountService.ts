
// NOTE (F-02): the former passwordUsedByOtherAccount() check was removed. It told anyone who tried to
// register whether a password matched another account with the same email (a password-guessing oracle).
// Logins now name the account type, so two accounts of one email may safely share nothing.

/** Last 9 digits of a phone number column, for matching numbers written in different formats. */
const phoneKey = (col: string) => `RIGHT(REGEXP_REPLACE(COALESCE(${col}, ''), '\\D', '', 'g'), 9)`;

/**
 * SQL condition that is TRUE when the supplier (users alias `s`) must NOT see ticket (alias `t`)
 * because the ticket was raised by the same person — matched on the customer account's email/phone
 * or on the contact email/phone given on the request.
 *
 * Keeps customer and supplier accounts of the same person anonymous from each other.
 */
export function ticketHiddenFromSupplierSql(s: string, t: string): string {
  return `EXISTS (
    SELECT 1
    FROM customers hc
    LEFT JOIN users hcu ON hcu.id = ${t}.customer_user_id
    WHERE hc.ticket_id = ${t}.id
      AND (
        LOWER(hc.email) = LOWER(${s}.email)
        OR LOWER(COALESCE(hcu.email, '')) = LOWER(${s}.email)
        OR (
          LENGTH(REGEXP_REPLACE(COALESCE(${s}.phone, ''), '\\D', '', 'g')) >= 7
          AND (${phoneKey('hc.phone')} = ${phoneKey(`${s}.phone`)}
               OR ${phoneKey('hcu.phone')} = ${phoneKey(`${s}.phone`)})
        )
      )
  )`;
}
