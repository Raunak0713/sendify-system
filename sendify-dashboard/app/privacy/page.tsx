import LegalLayout from "../../components/LegalLayout"

export default function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy">
      <p>
        We respect your privacy. Any information collected is only used to process payments and improve our service. We
        do not share your data with third parties.
      </p>
      <p>
        For questions, contact us at{" "}
        <a href="mailto:support@sendify.100xbuild.com" className="text-[#FFC700] underline">
          support@sendify.100xbuild.com
        </a>
        .
      </p>
    </LegalLayout>
  )
}
