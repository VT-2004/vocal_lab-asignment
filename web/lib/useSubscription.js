"use client";
import { useEffect, useRef, useState } from "react";
import { createClient } from "graphql-ws";
import { nhost } from "./nhost";

const WS_URL = process.env.NEXT_PUBLIC_HASURA_GRAPHQL_WS_URL;

export function useSubscription(query, variables) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const clientRef = useRef(null);

  useEffect(() => {
    if (!query) return;

    const client = createClient({
      url: WS_URL,
      connectionParams: async () => {
        await nhost.auth.isAuthenticatedAsync();
        return {
          headers: {
            Authorization: `Bearer ${nhost.auth.getAccessToken()}`,
          },
        };
      },
    });
    clientRef.current = client;

    const unsubscribe = client.subscribe(
      { query, variables },
      {
        next: (result) => setData(result.data),
        error: (err) => setError(err),
        complete: () => { },
      }
    );

    return () => {
      unsubscribe();
      client.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, JSON.stringify(variables)]);

  return { data, error };
}
