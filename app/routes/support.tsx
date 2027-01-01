import { useLoaderData } from "react-router";
import { supportLink } from "../lib/support-link.mjs";

export function loader() {
  const candidate = supportLink(process.env.SUPPORT_URL);
  const appOrigin = process.env.SHOPIFY_APP_URL;
  const url = candidate ? new URL(candidate) : null;
  const isSelf = url && appOrigin && url.origin === appOrigin.replace(/\/$/, "") &&
    url.pathname.replace(/\/$/, "") === "/support";
  const link = isSelf ? null : candidate;
  return Response.json({ link }, {
    status: link ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export default function Support() {
  const { link } = useLoaderData<{ link: string | null }>();
  return (
    <main lang="ja" style={{ maxWidth: "42rem", margin: "3rem auto", padding: "0 1rem", fontFamily: "system-ui" }}>
      <h1>BridgePoint サポート</h1>
      {link ? (
        <>
          <p>ご利用方法や不具合、個人情報に関するお問い合わせはこちらからご連絡ください。</p>
          <p><a href={link}>サポート窓口へ</a></p>
          <p>最初のお問い合わせには、パスワード、アクセストークン、購入者の個人情報を含めないでください。</p>
        </>
      ) : <p>現在、サポート窓口を表示できません。</p>}
    </main>
  );
}
