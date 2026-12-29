import LegalLayout from "../../components/LegalLayout"

export default function ContactPage() {
  return (
    <LegalLayout title="Contact Us">
      <p>For any questions, support, or issues, feel free to reach out to us:</p>
      <ul className="list-disc list-inside">
        <li>
          Email:{" "}
          <a href="mailto:support@sendify.100xbuild.com" className="text-[#FFC700] underline">
            support@sendify.100xbuild.com
          </a>
        </li>
      </ul>
      <p>We aim to respond within 24-48 hours.</p>
    </LegalLayout>
  )
}
