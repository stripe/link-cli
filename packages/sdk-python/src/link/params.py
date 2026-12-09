"""Typed request dictionaries, usable with resource keyword arguments."""

from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final, Required, TypedDict

from ._types import (
    ApprovalMethod,
    AuthenticationMethod,
    CredentialType,
    DeviceType,
    RecurringInterval,
    ReportOutcome,
    ReportTag,
    TransactionOrigin,
)


@dataclass(frozen=True)
class GetAccessTokenOptions:
    force_refresh: bool = False


AccessTokenProvider = Callable[[GetAccessTokenOptions], str]
AsyncAccessTokenProvider = Callable[[GetAccessTokenOptions], str | Awaitable[str]]


class TotalParams(TypedDict):
    type: str
    display_text: str
    amount: int


class LineItemParams(TypedDict, total=False):
    name: Required[str]
    url: str | None
    image_url: str | None
    description: str | None
    sku: str | None
    totals: Sequence[TotalParams] | None
    quantity: int | None
    unit_amount: int | None
    product_url: str | None


class ApprovalDetailParams(TypedDict, total=False):
    approved_at: Required[int]
    approval_method: Required[ApprovalMethod]
    app_name: Required[str]
    external_user_id: Required[str]
    ip_address: str | None
    user_agent: str | None
    device_type: DeviceType | None
    agent_log_id: str | None
    external_user_name: str | None
    external_session_id: str | None
    device_id: str | None
    authentication_method: AuthenticationMethod | None


class SpendRequestRecurringParams(TypedDict, total=False):
    """Spending-limit reset period. interval_count defaults to 1 when omitted."""

    interval: Required[RecurringInterval]
    interval_count: int


class CreateSpendRequestParams(TypedDict, total=False):
    context: Required[str]
    idempotency_key: str | None
    completion_callback_url: str | None
    nonce: str | None
    payment_details: str | None
    credential_type: CredentialType | None
    network_id: str | None
    merchant_account_id: str | None
    amount: int | None
    # Experimental. 0..amount minor units; omit for an automatic buffer, 0 to opt out.
    buffer_amount: int | None
    currency: str | None
    merchant_name: str | None
    merchant_url: str | None
    line_items: Sequence[LineItemParams] | None
    totals: Sequence[TotalParams] | None
    request_approval: bool | None
    test: bool | None
    approval_details: ApprovalDetailParams | None
    metadata: Mapping[str, str] | None
    # Unix seconds or ISO timestamp ending in Z (UTC); see create().
    expires_at: int | str | None
    recurring: SpendRequestRecurringParams | None


class UpdateSpendRequestParams(TypedDict, total=False):
    payment_details: str | None
    amount: int | None
    # Experimental. Only while created or pending_approval; 0 removes the buffer.
    buffer_amount: int | None
    merchant_url: str | None
    profile_id: str | None
    merchant_id: str | None
    currency: str | None
    line_items: Sequence[LineItemParams] | None
    totals: Sequence[TotalParams] | None


class ListSpendRequestsParams(TypedDict, total=False):
    include_history: bool


class RetrieveSpendRequestParams(TypedDict, total=False):
    include: Sequence[str] | None


class ListTransactionsParams(TypedDict, total=False):
    limit: int | None
    starting_after: str | None
    ending_before: str | None
    start_date: str | None
    end_date: str | None
    category: str | None
    origin: TransactionOrigin | None
    sources: Sequence[str] | None


class ListSourcesParams(TypedDict, total=False):
    limit: int | None
    starting_after: str | None
    ending_before: str | None


class ListBalancesParams(ListSourcesParams, total=False):
    sources: Sequence[str] | None


class ListInsightTypesParams(TypedDict, total=False):
    limit: int | None
    starting_after: str | None


class ListInsightsParams(ListInsightTypesParams, total=False):
    insights: Sequence[str] | None


REPORT_ATTEMPT_TRACE_MAX_LENGTH: Final = 8000
"""Server-side cap on ``attempt_trace``. The API truncates longer values."""


class CreateReportParams(TypedDict, total=False):
    domain: Required[str]
    outcome: Required[ReportOutcome]
    spend_request_id: Required[str]
    tags: Sequence[ReportTag] | None
    step: str | None
    freeform_context: str | None
    attempt_trace: str | None
