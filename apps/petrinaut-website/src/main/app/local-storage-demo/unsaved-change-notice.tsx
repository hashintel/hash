/** Host notice for a change the repository refused to save. */
export const UnsavedChangeNotice = ({ message }: { message: string }) => (
  <p
    role="alert"
    style={{
      background: "#fff1f0",
      border: "1px solid #ffa39e",
      borderRadius: 8,
      boxShadow: "0 2px 8px rgba(20, 33, 50, 0.12)",
      color: "#a8071a",
      margin: 0,
      padding: "10px 12px",
    }}
  >
    Changes not saved: {message} The editor shows the last saved version.
  </p>
);
