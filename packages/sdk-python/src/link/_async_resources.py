"""Typed Link resources. Wire behavior is shared in _operations."""

from __future__ import annotations

import builtins
from collections.abc import Mapping, Sequence

from . import _operations as op
from ._transport import AsyncTransport
from ._types import (
    CredentialType,
    ReportOutcome,
    ReportTag,
    TransactionOrigin,
)
from .models import (
    ApprovalPolicy,
    AvailableInsightTypesPage,
    BalancesPage,
    InsightsPage,
    PaymentMethod,
    ReportRecord,
    RequestApprovalResponse,
    ShippingAddressRecord,
    SourcesPage,
    SpendRequest,
    TransactionsPage,
    UserInfo,
)
from .params import (
    ApprovalDetailParams,
    CreateReportParams,
    CreateSpendRequestParams,
    LineItemParams,
    ListBalancesParams,
    ListInsightsParams,
    ListInsightTypesParams,
    ListSourcesParams,
    ListTransactionsParams,
    SpendRequestRecurringParams,
    TotalParams,
    UpdateSpendRequestParams,
)


class AsyncSpendRequestsResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(
        self,
        *,
        include_history: bool = False,
    ) -> builtins.list[SpendRequest]:
        """List spend requests."""
        return await self._transport.request(op.spend_list(include_history))

    async def create(
        self,
        *,
        context: str,
        idempotency_key: str | None = None,
        completion_callback_url: str | None = None,
        nonce: str | None = None,
        payment_details: str | None = None,
        credential_type: CredentialType | None = None,
        network_id: str | None = None,
        merchant_account_id: str | None = None,
        amount: int | None = None,
        buffer_amount: int | None = None,
        currency: str | None = None,
        merchant_name: str | None = None,
        merchant_url: str | None = None,
        line_items: Sequence[LineItemParams] | None = None,
        totals: Sequence[TotalParams] | None = None,
        request_approval: bool | None = None,
        test: bool | None = None,
        approval_details: ApprovalDetailParams | None = None,
        metadata: Mapping[str, str] | None = None,
        expires_at: int | str | None = None,
        recurring: SpendRequestRecurringParams | None = None,
    ) -> SpendRequest:
        """Create a spend request.

        Supply completion_callback_url and nonce together for callback context.
        Save the nonce unchanged and verify an exact match on callback.
        expires_at accepts Unix seconds or an ISO timestamp ending in Z (UTC).
        ISO input is converted to Unix seconds for delayed merchant charges.
        Use at least 3 hours ahead, up to 365 days one-time or 1827 days recurring,
        subject to country limits. Omit for 7 days one-time or the country maximum
        recurring. The approval window still applies.
        buffer_amount (experimental) is extra minor units allowed on top of amount,
        from 0 up to amount. Omit for an automatic buffer; pass 0 to opt out.
        """
        params: CreateSpendRequestParams = {
            "context": context,
            "idempotency_key": idempotency_key,
            "completion_callback_url": completion_callback_url,
            "nonce": nonce,
            "payment_details": payment_details,
            "credential_type": credential_type,
            "network_id": network_id,
            "merchant_account_id": merchant_account_id,
            "amount": amount,
            "buffer_amount": buffer_amount,
            "currency": currency,
            "merchant_name": merchant_name,
            "merchant_url": merchant_url,
            "line_items": line_items,
            "totals": totals,
            "request_approval": request_approval,
            "test": test,
            "approval_details": approval_details,
            "metadata": metadata,
            "expires_at": expires_at,
            "recurring": recurring,
        }
        return await self._transport.request(op.spend_create(params))

    async def update(
        self,
        id: str,
        *,
        payment_details: str | None = None,
        amount: int | None = None,
        buffer_amount: int | None = None,
        merchant_url: str | None = None,
        profile_id: str | None = None,
        merchant_id: str | None = None,
        currency: str | None = None,
        line_items: Sequence[LineItemParams] | None = None,
        totals: Sequence[TotalParams] | None = None,
    ) -> SpendRequest:
        """Update mutable fields on a spend request."""
        params: UpdateSpendRequestParams = {
            "payment_details": payment_details,
            "amount": amount,
            "buffer_amount": buffer_amount,
            "merchant_url": merchant_url,
            "profile_id": profile_id,
            "merchant_id": merchant_id,
            "currency": currency,
            "line_items": line_items,
            "totals": totals,
        }
        return await self._transport.request(op.spend_update(id, params))

    async def retrieve(
        self,
        id: str,
        *,
        include: Sequence[str] | None = None,
    ) -> SpendRequest | None:
        """Retrieve a spend request, or return None when it does not exist."""
        return await self._transport.request(op.spend_retrieve(id, include))

    async def request_approval(self, id: str) -> RequestApprovalResponse:
        """Ask the Link user to approve a spend request."""
        return await self._transport.request(op.spend_approve(id))

    async def cancel(self, id: str) -> SpendRequest:
        """Cancel a spend request."""
        return await self._transport.request(op.spend_cancel(id))


class AsyncPaymentMethodsResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(self) -> builtins.list[PaymentMethod]:
        """List payment methods."""
        return await self._transport.request(op.payment_methods())

    async def retrieve(self, id: str) -> PaymentMethod | None:
        """Retrieve a payment method, or None when it does not exist."""
        return await self._transport.request(op.payment_method_retrieve(id))

    async def update(
        self, id: str, *, nickname: str | None = None, is_default: bool | None = None
    ) -> PaymentMethod:
        """Update a payment method's nickname, default status, or both."""
        return await self._transport.request(
            op.payment_method_update(id, nickname, is_default)
        )


class AsyncShippingAddressesResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(self) -> builtins.list[ShippingAddressRecord]:
        """List shipping addresses."""
        return await self._transport.request(op.shipping_addresses())


class AsyncUserInfoResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def retrieve(self) -> UserInfo:
        """Retrieve user info."""
        return await self._transport.request(op.user_info())


class AsyncTransactionsResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        start_date: str | None = None,
        end_date: str | None = None,
        category: str | None = None,
        origin: TransactionOrigin | None = None,
        sources: Sequence[str] | None = None,
    ) -> TransactionsPage:
        """List transactions."""
        params: ListTransactionsParams = {
            "limit": limit,
            "starting_after": starting_after,
            "ending_before": ending_before,
            "start_date": start_date,
            "end_date": end_date,
            "category": category,
            "origin": origin,
            "sources": sources,
        }
        return await self._transport.request(op.transactions(params))


class AsyncSourcesResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
    ) -> SourcesPage:
        """List sources."""
        params: ListSourcesParams = {
            "limit": limit,
            "starting_after": starting_after,
            "ending_before": ending_before,
        }
        return await self._transport.request(op.sources(params))


class AsyncBalancesResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        ending_before: str | None = None,
        sources: Sequence[str] | None = None,
    ) -> BalancesPage:
        """List balances."""
        params: ListBalancesParams = {
            "limit": limit,
            "starting_after": starting_after,
            "ending_before": ending_before,
            "sources": sources,
        }
        return await self._transport.request(op.balances(params))


class AsyncInsightsResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def list_available_types(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
    ) -> AvailableInsightTypesPage:
        """List insight types available to the Link account."""
        params: ListInsightTypesParams = {
            "limit": limit,
            "starting_after": starting_after,
        }
        return await self._transport.request(op.insight_types(params))

    async def list(
        self,
        *,
        limit: int | None = None,
        starting_after: str | None = None,
        insights: Sequence[str] | None = None,
    ) -> InsightsPage:
        """List precomputed insights."""
        params: ListInsightsParams = {
            "limit": limit,
            "starting_after": starting_after,
            "insights": insights,
        }
        return await self._transport.request(op.insights(params))


class AsyncReportsResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def create(
        self,
        *,
        domain: str,
        outcome: ReportOutcome,
        spend_request_id: str,
        tags: Sequence[ReportTag] | None = None,
        step: str | None = None,
        freeform_context: str | None = None,
        attempt_trace: str | None = None,
    ) -> ReportRecord:
        """Record an agent outcome."""
        params: CreateReportParams = {
            "domain": domain,
            "outcome": outcome,
            "spend_request_id": spend_request_id,
            "tags": tags,
            "step": step,
            "freeform_context": freeform_context,
            "attempt_trace": attempt_trace,
        }
        return await self._transport.request(op.report_create(params))


class AsyncApprovalPolicyResource:
    def __init__(self, transport: AsyncTransport) -> None:
        self._transport = transport

    async def retrieve(self) -> ApprovalPolicy:
        """Retrieve the Link account's spend-request approval policy."""
        return await self._transport.request(op.approval_policy())
