export declare function queryLayer(options: () => any, queryClient: () => any, infinite: boolean): {
  readonly data: any
  readonly meta: { readonly status: "pending" | "error" | "success"; readonly fetchStatus: "fetching" | "paused" | "idle"; readonly error: any; readonly dataUpdatedAt: number; readonly errorUpdatedAt: number; readonly dataUpdateCount: number; readonly errorUpdateCount: number; readonly fetchFailureCount: number; readonly fetchFailureReason: any; readonly isInvalidated: boolean }
  readonly mountedAt: { readonly dataUpdateCount: number; readonly errorUpdateCount: number }
  readonly placeholderShown: boolean
  readonly fetching: boolean
  readonly loading: boolean
  readonly refetching: boolean
  readonly fetchingNextPage: boolean
  readonly fetchingPreviousPage: boolean
  readonly refetchingAll: boolean
  readonly isEnabled: boolean
  readonly isStale: boolean
  readonly promise: Promise<any>
  refetch: (options?: any) => Promise<any>
  readonly direction: "forward" | "backward" | undefined
  readonly pageOptions: any
  readonly pages: any
  readonly dataUpdatedAt: number
  fetchNextPage: (options?: any) => Promise<any>
  fetchPreviousPage: (options?: any) => Promise<any>
}
