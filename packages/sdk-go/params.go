package link

// GetAccessTokenOptions describes why an access token is being requested.
type GetAccessTokenOptions struct {
	ForceRefresh bool
}

// SpendRequestRecurringParams defines the spending-limit reset period.
type SpendRequestRecurringParams struct {
	Interval RecurringInterval `json:"interval"`
	// IntervalCount must be positive when set. Omit to use the server default of 1.
	IntervalCount *int64 `json:"interval_count,omitempty"`
}

// CreateSpendRequestParams contains fields accepted when creating a spend request.
type CreateSpendRequestParams struct {
	// CompletionCallbackURL is included in returned approval and supported action URLs.
	// Supply together with Nonce; the API validates URL security.
	CompletionCallbackURL *string `json:"completion_callback_url,omitempty"`
	// Nonce is an opaque callback value. Save unchanged and verify an exact match on callback.
	// Supply together with CompletionCallbackURL.
	Nonce             *string                      `json:"nonce,omitempty"`
	IdempotencyKey    *string                      `json:"idempotency_key,omitempty"`
	PaymentDetails    *string                      `json:"payment_details,omitempty"`
	CredentialType    *CredentialType              `json:"credential_type,omitempty"`
	NetworkID         *string                      `json:"network_id,omitempty"`
	MerchantAccountID *string                      `json:"merchant_account_id,omitempty"`
	Amount            *int64                       `json:"amount,omitempty"`
	Currency          *string                      `json:"currency,omitempty"`
	MerchantName      *string                      `json:"merchant_name,omitempty"`
	MerchantURL       *string                      `json:"merchant_url,omitempty"`
	Context           string                       `json:"context"`
	LineItems         []LineItem                   `json:"line_items,omitempty"`
	Totals            []Total                      `json:"totals,omitempty"`
	RequestApproval   *bool                        `json:"request_approval,omitempty"`
	Test              *bool                        `json:"test,omitempty"`
	ApprovalDetails   *ApprovalDetail              `json:"approval_details,omitempty"`
	Metadata          map[string]string            `json:"metadata,omitempty"`
	Recurring         *SpendRequestRecurringParams `json:"recurring,omitempty"`
	// ExpiresAt is the request expiry in Unix seconds, for delayed merchant charges.
	// At least 3 hours ahead; up to 365 days one-time or 1827 days recurring,
	// subject to country limits. Omit for 7 days one-time or the country maximum recurring.
	// Does not extend the approval window.
	ExpiresAt *int64 `json:"expires_at,omitempty"`
	// BufferAmount is extra minor units that may be authorized or captured on top
	// of Amount (tips, substitutions, incidentals). Integer from 0 up to Amount;
	// the ceiling is Amount + BufferAmount. Nil lets Link choose a buffer
	// automatically; a pointer to 0 opts out. Experimental: rejected as an
	// unknown parameter unless enabled for your account.
	BufferAmount *int64 `json:"buffer_amount,omitempty"`
}

func (params CreateSpendRequestParams) MarshalJSON() ([]byte, error) {
	type wire CreateSpendRequestParams
	present := make(map[string]any)
	if params.LineItems != nil {
		present["line_items"] = params.LineItems
	}
	if params.Totals != nil {
		present["totals"] = params.Totals
	}
	if params.Metadata != nil {
		present["metadata"] = params.Metadata
	}
	return marshalExtra(wire(params), present)
}

// UpdateSpendRequestParams contains mutable spend-request fields. Non-nil empty
// slices are encoded as empty arrays so callers can clear line items and totals.
type UpdateSpendRequestParams struct {
	PaymentDetails *string    `json:"payment_details,omitempty"`
	Amount         *int64     `json:"amount,omitempty"`
	MerchantURL    *string    `json:"merchant_url,omitempty"`
	ProfileID      *string    `json:"profile_id,omitempty"`
	MerchantID     *string    `json:"merchant_id,omitempty"`
	Currency       *string    `json:"currency,omitempty"`
	LineItems      []LineItem `json:"line_items,omitempty"`
	Totals         []Total    `json:"totals,omitempty"`
	// BufferAmount replaces the buffer on top of Amount; a pointer to 0 removes it.
	// Only updatable while the request is created or pending_approval.
	// Experimental: rejected as an unknown parameter unless enabled for your account.
	BufferAmount *int64 `json:"buffer_amount,omitempty"`
}

func (params UpdateSpendRequestParams) MarshalJSON() ([]byte, error) {
	type wire UpdateSpendRequestParams
	present := make(map[string]any)
	if params.LineItems != nil {
		present["line_items"] = params.LineItems
	}
	if params.Totals != nil {
		present["totals"] = params.Totals
	}
	return marshalExtra(wire(params), present)
}

// ListSpendRequestsParams controls spend-request listing.
type ListSpendRequestsParams struct {
	IncludeHistory bool
}

// RetrieveSpendRequestParams controls expandable retrieve fields.
type RetrieveSpendRequestParams struct {
	Include []string
}

// ListTransactionsParams filters and paginates transactions.
type ListTransactionsParams struct {
	Limit         *int64             `json:"limit,omitempty"`
	StartingAfter *string            `json:"starting_after,omitempty"`
	EndingBefore  *string            `json:"ending_before,omitempty"`
	StartDate     *string            `json:"start_date,omitempty"`
	EndDate       *string            `json:"end_date,omitempty"`
	Category      *string            `json:"category,omitempty"`
	Origin        *TransactionOrigin `json:"origin,omitempty"`
	Sources       []string           `json:"sources,omitempty"`
}

// ListSourcesParams paginates connected sources.
type ListSourcesParams struct {
	Limit         *int64  `json:"limit,omitempty"`
	StartingAfter *string `json:"starting_after,omitempty"`
	EndingBefore  *string `json:"ending_before,omitempty"`
}

// ListBalancesParams filters and paginates balances.
type ListBalancesParams struct {
	Sources       []string `json:"sources,omitempty"`
	Limit         *int64   `json:"limit,omitempty"`
	StartingAfter *string  `json:"starting_after,omitempty"`
	EndingBefore  *string  `json:"ending_before,omitempty"`
}

// ListInsightTypesParams paginates available insight types.
type ListInsightTypesParams struct {
	Limit         *int64  `json:"limit,omitempty"`
	StartingAfter *string `json:"starting_after,omitempty"`
}

// ListInsightsParams filters and paginates insights.
type ListInsightsParams struct {
	Limit         *int64   `json:"limit,omitempty"`
	StartingAfter *string  `json:"starting_after,omitempty"`
	Insights      []string `json:"insights,omitempty"`
}

// ReportOutcome is the result of an agent attempt.
type ReportOutcome string

const (
	ReportOutcomeSuccess   ReportOutcome = "success"
	ReportOutcomeBlocked   ReportOutcome = "blocked"
	ReportOutcomeAbandoned ReportOutcome = "abandoned"
)

// ReportTag categorizes an observed agent outcome.
type ReportTag string

const (
	ReportTagStripeCheckout   ReportTag = "stripe_checkout"
	ReportTagCaptcha          ReportTag = "captcha"
	ReportTagAntiBotScript    ReportTag = "anti_bot_script"
	ReportTagCDNBlock         ReportTag = "cdn_block"
	ReportTagWAFBlock         ReportTag = "waf_block"
	ReportTagDNSBlock         ReportTag = "dns_block"
	ReportTagRateLimited      ReportTag = "rate_limited"
	ReportTagLoginRequired    ReportTag = "login_required"
	ReportTag3DSChallenge     ReportTag = "3ds_challenge"
	ReportTagPageInaccessible ReportTag = "page_inaccessible"
	ReportTagTimeout          ReportTag = "timeout"
	ReportTagSiteError        ReportTag = "site_error"
	ReportTagPaymentDeclined  ReportTag = "payment_declined"
	ReportTagOther            ReportTag = "other"
)

// CreateReportParams contains an agent-observation report.
type CreateReportParams struct {
	Domain          string        `json:"domain"`
	Outcome         ReportOutcome `json:"outcome"`
	SpendRequestID  string        `json:"spend_request_id"`
	Tags            []ReportTag   `json:"tags,omitempty"`
	Step            *string       `json:"step,omitempty"`
	FreeformContext *string       `json:"freeform_context,omitempty"`
	// AttemptTrace is the full replayable path the agent took. The API
	// truncates values longer than ReportAttemptTraceMaxLength.
	AttemptTrace *string `json:"attempt_trace,omitempty"`
}

// ReportAttemptTraceMaxLength is the server-side cap on AttemptTrace. Longer
// values are truncated by the API rather than rejected.
const ReportAttemptTraceMaxLength = 8000

func (params CreateReportParams) MarshalJSON() ([]byte, error) {
	type wire CreateReportParams
	present := make(map[string]any)
	if params.Tags != nil {
		present["tags"] = params.Tags
	}
	return marshalExtra(wire(params), present)
}

// ReportRecord is a persisted agent-observation report.
type ReportRecord struct {
	Object         string `json:"object"`
	CreatedAt      string `json:"created_at"`
	Domain         string `json:"domain"`
	Outcome        string `json:"outcome"`
	SpendRequestID string `json:"spend_request_id"`
	Status         string `json:"status"`
}
