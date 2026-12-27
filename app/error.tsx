'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="frame narrow">
      <section className="band pad stack" role="alert">
        <h1>Something went wrong</h1>
        <p className="lede">The page could not be shown. The detail is in the server log.</p>
        <div>
          <button type="button" className="btn btn-primary" onClick={reset}>
            Try again
          </button>
        </div>
      </section>
    </main>
  );
}
