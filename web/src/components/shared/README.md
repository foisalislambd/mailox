# Shared shell components

Mounted once by `App.tsx` (`ConfirmProvider`, `ToastProvider`); import from
`../shared` (admin views: `../../components/shared` — adjust to your path).

## Confirm instead of `window.confirm`

```tsx
const confirm = useConfirm();
if (!(await confirm({
  title: `Delete mailbox ${username}?`,
  message: "Its mail will no longer be accessible.",
  confirmLabel: "Delete",
  danger: true,
}))) return;
```

Options: `title`, `message`, `confirmLabel`, `cancelLabel`, `danger`
(red button, Cancel focused first), `requireText` (type-to-confirm, e.g.
the domain name for domain deletion). Escape/backdrop cancels, focus
returns to the trigger. Controlled form: `<ConfirmDialog open … />`.

## Toast with Undo

```tsx
const toast = useToast();
toast.undo(`Deleted alias ${addr}`, () => restoreAlias(addr));
toast.push("Saved", { tone: "success" });
toast.push("Moved to Trash", { action: { label: "View", onClick: openTrash } });
```

`store.notify()` still works (same stack), but prefer `useToast()` for
anything reversible — deletes/moves should offer Undo instead of only a
confirm. Action toasts stay 8s; errors 9s.

## Impersonation ("login as")

Contract: `POST /api/v1/auth/impersonate {email}`,
`POST /api/v1/auth/impersonate/stop`, `/auth/me` includes
`impersonated_by`. Helpers in `impersonation.ts`
(`startImpersonation`, `stopImpersonation`, `isImpersonating`,
`impersonatedBy`); the amber banner is rendered by the shell everywhere.
After start/stop, refresh identity (`mailoxApi.me()` + `store.setCurrentUser`)
and `store.refreshLive()`.

## Create-form deep links (command palette)

Palette "Create mailbox/domain" navigates to the section, dispatches
`window` event `mailox:create` with `{ detail: { kind: "mailbox" | "domain" } }`,
stores `sessionStorage["mailox_create_intent"]`, and (bridge until views
listen) clicks the view's existing Add button. Views adopting this should
listen for the event / check the intent on mount and open their create
form, then clear the intent.

## Skeletons

`<PageSkeleton />` for route/page loads, `<SectionSkeleton rows={3} />`
for a refreshing panel — instead of bare "Loading…" text.
