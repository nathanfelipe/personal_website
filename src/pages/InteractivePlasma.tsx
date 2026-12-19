import { motion } from "framer-motion";
import { Link } from "react-router-dom";

const visualizations = [
  {
    to: "/interactive-plasma/blackhole",
    label: "Black Hole",
    date: "Relativistic Astrophysics",
    description:
      "Real-time Schwarzschild geodesic ray-tracing with relativistic Doppler beaming, photon ring, and gravitational lensing.",
  },
  {
    to: "/interactive-plasma/stellar-dynamo",
    label: "Stellar Dynamo",
    date: "Stellar Astrophysics",
    description:
      "Octant-cutaway hydromagnetic dynamo showing internal convection, tachocline shear, Hale cycles, and dipolar-to-multipolar field transitions.",
  },
  {
    to: "/interactive-plasma/heliophysics",
    label: "Heliophysics",
    date: "Space Physics",
    description:
      "Interactive Earth magnetosphere in GSM coordinates with dynamic solar wind compression, IMF Bz reconnection, and bow shock deflection.",
  },
  {
    to: "/interactive-plasma/nuclear-fusion",
    label: "Nuclear Fusion",
    date: "Laboratory Plasma",
    description:
      "3D magnetic confinement plasma comparing Wendelstein 7-X modular stellarator, helical, and tokamak geometries with Larmor orbits.",
  },
];

const fadeIn = {
  hidden: { opacity: 0, y: 15 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.1, duration: 0.4 },
  }),
};

const InteractivePlasma = () => {
  return (
    <div className="px-8 md:px-12 py-12 md:py-16 h-full overflow-y-auto relative">
      <div className="space-y-3 mb-12">
        <p className="text-xs tracking-[0.3em] uppercase text-white/50">Interactive Plasma</p>
        <div className="w-12 h-px bg-white/30" />
        <h1 className="text-2xl md:text-4xl font-serif text-white">GPU-powered plasma visualizations</h1>
      </div>

      <div className="space-y-0 divide-y divide-white/10">
        {visualizations.map((item, i) => (
          <motion.article
            key={item.to}
            custom={i}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true }}
            variants={fadeIn}
            className="py-8 first:pt-0 last:pb-0"
          >
            <Link to={item.to} className="block max-w-2xl group">
              <div className="space-y-2">
                <time className="text-[10px] text-white/40 tracking-wide uppercase">{item.date}</time>
                <h2 className="text-xl md:text-2xl font-serif text-white group-hover:text-white/70 transition-colors">
                  {item.label}
                </h2>
                <p className="text-sm text-white/60 leading-relaxed">{item.description}</p>
              </div>
            </Link>
          </motion.article>
        ))}
      </div>
    </div>
  );
};

export default InteractivePlasma;
