export async function handleProviderRoutes({
  req,
  res,
  pathname,
  readJson,
  sendJson,
  modelGroups,
  listProviderConnections,
  testProviderConnectionRequest,
  fetchProviderModelsRequest,
  saveProviderConnection,
  deleteProviderConnection,
}) {
  if (req.method === "GET" && pathname === "/api/models") {
    sendJson(res, 200, { modelGroups: await modelGroups() });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/providers/connections") {
    sendJson(res, 200, { providers: await listProviderConnections() });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/providers/connections/test") {
    const body = await readJson(req);
    sendJson(res, 200, { result: await testProviderConnectionRequest(body) });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/providers/connections/fetch-models") {
    const body = await readJson(req);
    sendJson(res, 200, await fetchProviderModelsRequest(body));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/providers/connections") {
    const body = await readJson(req);
    sendJson(res, 200, { provider: await saveProviderConnection(body) });
    return true;
  }

  const providerDeleteMatch = pathname.match(/^\/api\/providers\/connections\/([^/]+)$/);
  if (providerDeleteMatch && req.method === "DELETE") {
    await deleteProviderConnection(decodeURIComponent(providerDeleteMatch[1]));
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
