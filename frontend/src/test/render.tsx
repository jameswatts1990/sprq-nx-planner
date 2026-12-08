// Render components and hooks inside the app's providers (see main.tsx): React Query, the
// router and the toast region. Use these instead of Testing Library's bare render/renderHook
// for anything that calls useQuery/useMutation, useNavigate/useParams or showToast.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, type RenderOptions } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { vi } from "vitest";

import { ToastProvider } from "@/components/ui/Toast";

/** A fresh client per test: no retries (a failed request fails at once) and no cache sharing. */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}

export interface ProviderOptions {
  /** The URL the router starts at, e.g. "/samples/7" or "/settings?section=qc". */
  route?: string;
  /** A route pattern such as "/samples/:sampleId", for components that read useParams. */
  path?: string;
  queryClient?: QueryClient;
  /** Set when the test uses vi.useFakeTimers(), so user-event advances them while it waits. */
  fakeTimers?: boolean;
}

function wrapperFor({ route = "/", path, queryClient }: ProviderOptions & { queryClient: QueryClient }) {
  return function Providers({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[route]}>
          <ToastProvider>
            {path ? (
              <Routes>
                <Route path={path} element={children} />
              </Routes>
            ) : (
              children
            )}
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  };
}

function userFor(fakeTimers: boolean | undefined) {
  return userEvent.setup(fakeTimers ? { advanceTimers: vi.advanceTimersByTime } : {});
}

export function renderWithProviders(
  ui: ReactElement,
  { queryClient = createTestQueryClient(), fakeTimers, ...options }: ProviderOptions & Omit<RenderOptions, "wrapper"> = {},
) {
  const { route, path, ...renderOptions } = options;
  const result = render(ui, { wrapper: wrapperFor({ route, path, queryClient }), ...renderOptions });
  return { ...result, user: userFor(fakeTimers), queryClient };
}

/** The hook renders inside the same providers, so anything it shows through them (a toast and
 * its Undo button) is on `screen` and `user` can click it. */
export function renderHookWithProviders<Result>(
  hook: () => Result,
  { queryClient = createTestQueryClient(), fakeTimers, ...options }: ProviderOptions = {},
) {
  const result = renderHook(hook, { wrapper: wrapperFor({ ...options, queryClient }) });
  return { ...result, user: userFor(fakeTimers), queryClient };
}
