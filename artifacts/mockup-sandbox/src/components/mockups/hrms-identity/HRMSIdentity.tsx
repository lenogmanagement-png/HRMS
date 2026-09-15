export function HRMSIdentity() {
  return (
    <main
      style={{
        minHeight: "100vh",
        width: "100%",
        display: "grid",
        placeItems: "center",
        padding: "48px",
        boxSizing: "border-box",
        background:
          "radial-gradient(circle at 15% 20%, rgba(92, 184, 173, 0.12), transparent 30%), #f4f7f5",
        fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      }}
    >
      <section
        aria-label="HRMS identity"
        style={{
          position: "relative",
          width: "min(100%, 560px)",
          minHeight: "270px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          borderRadius: "18px",
          background: "#102b38",
          boxShadow:
            "0 24px 70px rgba(16, 43, 56, 0.22), 0 3px 8px rgba(16, 43, 56, 0.12)",
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            top: "-92px",
            right: "-76px",
            width: "220px",
            height: "220px",
            borderRadius: "50%",
            background: "rgba(111, 207, 191, 0.18)",
          }}
        />
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            bottom: "-56px",
            left: "-38px",
            width: "140px",
            height: "140px",
            border: "1px solid rgba(225, 243, 237, 0.22)",
            borderRadius: "50%",
          }}
        />
        <span
          aria-hidden="true"
          style={{
            position: "absolute",
            top: "32px",
            left: "38px",
            width: "9px",
            height: "9px",
            borderRadius: "50%",
            background: "#7ed8c5",
            boxShadow: "0 0 0 7px rgba(126, 216, 197, 0.11)",
          }}
        />
        <div style={{ position: "relative", textAlign: "center" }}>
          <p
            style={{
              margin: "0 0 18px",
              color: "#9bd9cb",
              fontSize: "11px",
              fontWeight: 700,
              letterSpacing: "0.28em",
              textTransform: "uppercase",
            }}
          >
            people / systems
          </p>
          <h1
            style={{
              margin: 0,
              color: "#f5fbf8",
              fontSize: "clamp(56px, 12vw, 96px)",
              fontWeight: 800,
              letterSpacing: "-0.075em",
              lineHeight: 0.9,
            }}
          >
            HRMS
          </h1>
          <div
            aria-hidden="true"
            style={{
              width: "44px",
              height: "3px",
              margin: "24px auto 0",
              borderRadius: "999px",
              background: "#7ed8c5",
            }}
          />
        </div>
      </section>
    </main>
  );
}