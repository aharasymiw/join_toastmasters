import {
  DUES_TIERS,
  MONTH_NAMES,
  formatCents,
  formatRate,
  type FeeBreakdown,
  type MembershipType,
  type Period,
} from "../shared/fees.ts";
import { STATE_TAX, isStateCode } from "../shared/tax.ts";

function Money(props: { cents: number }) {
  return <span className="money">${formatCents(props.cents)}</span>;
}

/**
 * The paper form's month grid. Today's month is ticked for the applicant; the
 * other eleven boxes are disabled. Nothing here can be edited.
 */
function DuesCalendar(props: { period: Period }) {
  return (
    <div className="dues" role="group" aria-label="Membership dues by start month">
      {DUES_TIERS.map((tier) => {
        const active = tier.months.some((month) => month === props.period.month);
        return (
          <div key={tier.cents} className={active ? "dues-row dues-row-active" : "dues-row"}>
            {tier.months.map((month, index) => {
              const name = MONTH_NAMES[month - 1];
              const current = month === props.period.month;
              return (
                <span key={month} className="dues-month">
                  {index === 1 && <span className="dues-or">or</span>}
                  <label>
                    <input
                      type="checkbox"
                      name={`startMonth-${month}`}
                      checked={current}
                      // Checked by the calendar, not the applicant: the current
                      // month is locked on, every other month is greyed out.
                      disabled={!current}
                      readOnly={current}
                      aria-readonly={current || undefined}
                      onChange={() => {}}
                    />
                    {name}
                  </label>
                </span>
              );
            })}
            <span className="dues-rate">
              <Money cents={tier.cents} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function FeesSection(props: {
  fees: FeeBreakdown;
  period: Period;
  membershipType: MembershipType;
  state: string;
}) {
  const { fees, period, membershipType, state } = props;
  const monthLabel = `${MONTH_NAMES[period.month - 1]} ${period.year}`;
  const tax = isStateCode(state) ? STATE_TAX[state] : undefined;

  let taxNote: string;
  if (!tax) {
    taxNote = "Choose your state in the mailing address to estimate sales tax.";
  } else if (fees.salesTaxCents > 0) {
    taxNote = `${tax.name}: ${formatRate(fees.taxRate)}% state rate on $${formatCents(fees.taxableCents)}.`;
  } else {
    taxNote = `No sales tax estimated for ${tax.name}.`;
  }

  return (
    <>
      <p>
        Dues and fees are payable in advance and are{" "}
        <strong>not refundable or transferable from one member to another</strong>. You don’t pay
        here; a club officer collects payment after reviewing your application.
      </p>

      <div className="ledger">
        <div className="ledger-line">
          <div>
            <p className="ledger-label">1. New member fee (US$25)</p>
            <p className="hint">
              Paid only by new members, this fee covers the cost of the first education path, online
              copy of The Navigator, and processing.
            </p>
          </div>
          <output className="ledger-amount" aria-label="New member fee">
            <Money cents={fees.newMemberFeeCents} />
          </output>
        </div>

        <div className="ledger-line ledger-line-stacked">
          <div className="ledger-head">
            <div>
              <p className="ledger-label">2. Membership dues</p>
              <p className="hint">
                Paid twice a year by all members, membership dues are pro-rated from the member’s
                start month.
              </p>
            </div>
            <output className="ledger-amount" aria-label="Membership dues">
              <Money cents={fees.duesCents} />
            </output>
          </div>
          <p className="dues-began">
            Date my membership began: <strong>{monthLabel}</strong>
          </p>
          <DuesCalendar period={period} />
          <p className="hint">
            The month is set from today’s date and can’t be changed. If you submit in a later month,
            the dues are recalculated for that month.
          </p>
        </div>

        <div className="ledger-line">
          <div>
            <p className="ledger-label">3. Estimated sales tax</p>
            <p className="hint" aria-live="polite">
              {taxNote} Toastmasters International sets the final tax when the club files your
              application.
            </p>
          </div>
          <output className="ledger-amount" aria-label="Estimated sales tax">
            <Money cents={fees.salesTaxCents} />
          </output>
        </div>

        <div className="ledger-line ledger-total">
          <div>
            <p className="ledger-label">4. Total payment to Toastmasters International</p>
            <p className="hint">Total of 1, 2, and 3.</p>
          </div>
          <output
            className="ledger-amount"
            aria-label="Total payment to Toastmasters International"
          >
            <Money cents={fees.totalInternationalCents} />
          </output>
        </div>
      </div>

      <div className="worksheet">
        <h3>Club dues and fees worksheet</h3>
        <p className="hint">
          Club dues must be paid directly to the club. World Headquarters cannot process payments
          for club dues.
        </p>
        <div className="worksheet-line">
          <span>
            International fees and dues <span className="optional">(from line 4 above)</span>
          </span>
          <Money cents={fees.totalInternationalCents} />
        </div>
        <div className="worksheet-line">
          <label htmlFor="club-new-member-fee">Club new member fee</label>
          <input
            id="club-new-member-fee"
            name="clubNewMemberFee"
            className="worksheet-input"
            value={formatCents(fees.clubNewMemberFeeCents)}
            disabled
            readOnly
          />
        </div>
        <div className="worksheet-line">
          <label htmlFor="club-dues">Club dues</label>
          <input
            id="club-dues"
            name="clubDues"
            className="worksheet-input"
            value={formatCents(fees.clubDuesCents)}
            disabled
            readOnly
          />
        </div>
        <div className="worksheet-line worksheet-total">
          <span>Total payment to club</span>
          <output aria-label="Total payment to club">
            <Money cents={fees.totalClubCents} />
          </output>
        </div>
        {membershipType !== "new" && (
          <p className="hint">The new member fees apply only to new members.</p>
        )}
      </div>
    </>
  );
}

/** Compact fee table for the confirmation screens. */
export function FeeSummary(props: {
  fees: FeeBreakdown;
  period: Period;
  membershipType: MembershipType;
}) {
  const { fees, period, membershipType } = props;
  const clubExtras = fees.clubNewMemberFeeCents + fees.clubDuesCents;
  return (
    <table className="summary">
      <caption>What you can expect to pay</caption>
      <tbody>
        {membershipType === "new" && (
          <tr>
            <th scope="row">New member fee</th>
            <td>
              <Money cents={fees.newMemberFeeCents} />
            </td>
          </tr>
        )}
        <tr>
          <th scope="row">
            Membership dues, from {MONTH_NAMES[period.month - 1]} {period.year}
          </th>
          <td>
            <Money cents={fees.duesCents} />
          </td>
        </tr>
        <tr>
          <th scope="row">Estimated sales tax</th>
          <td>
            <Money cents={fees.salesTaxCents} />
          </td>
        </tr>
        <tr className={clubExtras > 0 ? undefined : "summary-total"}>
          <th scope="row">Total to Toastmasters International</th>
          <td>
            <Money cents={fees.totalInternationalCents} />
          </td>
        </tr>
        {clubExtras > 0 && (
          <>
            <tr>
              <th scope="row">Club fees and dues</th>
              <td>
                <Money cents={clubExtras} />
              </td>
            </tr>
            <tr className="summary-total">
              <th scope="row">Total payment to club</th>
              <td>
                <Money cents={fees.totalClubCents} />
              </td>
            </tr>
          </>
        )}
      </tbody>
    </table>
  );
}
