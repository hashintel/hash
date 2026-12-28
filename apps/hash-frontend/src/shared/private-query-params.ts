// A logout or sign-in destination can contain an entire filtered URL.
export const privateQueryParams = ["filter", "return_to"];

export const hasPrivateQueryParam = (params: URLSearchParams) =>
  privateQueryParams.some((key) => params.has(key));
