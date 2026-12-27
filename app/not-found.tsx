export default function NotFound() {
  return (
    <main className="frame narrow">
      <section className="band pad stack">
        <h1>Page not found</h1>
        <p className="lede">There is nothing at this address.</p>
        <div>
          <a className="btn btn-primary" href="/">
            Back to the console
          </a>
        </div>
      </section>
    </main>
  );
}
