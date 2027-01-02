import { sendSample } from "./actions";

export function SampleSender() {
  return (
    <form action={sendSample}>
      <button type="submit">Send notification</button>
    </form>
  );
}
