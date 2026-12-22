export declare function queryRows<TCombined>(
  queriesOptions: () => { queries: readonly any[]; combine?: (result: any) => TCombined },
  queryClient: () => any,
  useQuery: (options: any, queryClient?: any) => any,
): TCombined;
